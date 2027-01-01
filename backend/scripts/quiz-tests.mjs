// Redo rule tests (SES-05..SES-10) against a running backend.
// Rule: wrong answers of the end-of-session quiz must be redone on a LATER day before new content (new session log / new quiz).
// Run: node scripts/quiz-tests.mjs   (needs backend :4000 and PostgreSQL in Docker `persoai-postgres`)
// Writes docs/quiz-tests.log. It registers two throwaway accounts (quiz-test-*@example.test) and deletes them at the end
// (goal, plan, task, quiz sessions, attempts and redo items go with them). Other users' data is never touched.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const PASSWORD = 'matkhau-thu-123';
const EMAIL_A = `quiz-test-${STAMP}-a@example.test`;
const EMAIL_B = `quiz-test-${STAMP}-b@example.test`;
const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

let pass = 0;
let fail = 0;
const out = [];
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`;
  out.push(line);
  if (!ok) console.log(line);
}
function section(t) {
  out.push('', `## ${t}`);
  console.log(`## ${t}`);
}
function psql(sql) {
  return execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', 'persoai', '-At', '-c', sql], { encoding: 'utf8' }).trim();
}
function client() {
  let cookie = '';
  return {
    async call(method, path, body) {
      const res = await fetch(`${API}/api${path}`, {
        method,
        headers: { Connection: 'close', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON */
      }
      return { status: res.status, json };
    },
  };
}

async function main() {
  out.push(`Quiz / redo tests — ${new Date().toISOString()} — ${API}`);
  const a = client();
  const b = client();
  const ra = await a.call('POST', '/auth/register', { email: EMAIL_A, password: PASSWORD, displayName: 'Thử A', consent: true });
  const rb = await b.call('POST', '/auth/register', { email: EMAIL_B, password: PASSWORD, displayName: 'Thử B', consent: true });
  check('Tạo 2 tài khoản thử', ra.status === 201 && rb.status === 201);
  const uidA = ra.json?.user?.id;
  const uidB = rb.json?.user?.id;
  if (!uidA || !uidB) throw new Error('Không tạo được tài khoản thử; dừng.');
  try {
    await body(a, b, uidA, uidB);
  } finally {
    psql(`DELETE FROM app_user WHERE email LIKE 'quiz-test-${STAMP}-%@example.test'`);
    check(
      'Đã xoá 2 tài khoản thử và dữ liệu đi kèm',
      psql(`SELECT COUNT(*) FROM app_user WHERE email LIKE 'quiz-test-${STAMP}-%@example.test'`) === '0' &&
        psql(`SELECT COUNT(*) FROM retest_item WHERE user_id IN ('${uidA}', '${uidB}')`) === '0' &&
        psql(`SELECT COUNT(*) FROM quiz_session WHERE user_id IN ('${uidA}', '${uidB}')`) === '0',
    );
  }
  out.push('', `Tổng: ${pass} đạt, ${fail} lỗi.`);
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}

/** Move a student's quiz history one day back, as if it all happened yesterday. */
function backdate(uid, days = 1) {
  psql(`UPDATE retest_item SET created_at = created_at - interval '${days} day' WHERE user_id = '${uid}'`);
  psql(`UPDATE quiz_session SET started_at = started_at - interval '${days} day', finished_at = finished_at - interval '${days} day' WHERE user_id = '${uid}'`);
  psql(`UPDATE quiz_check SET day = day - ${Number(days)} WHERE user_id = '${uid}'`);
}

async function body(a, b, uidA, uidB) {
  const goalId = psql(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uidA}', 'csdl', 'Thử', '2026-12-31', 'high') RETURNING id`).split('\n')[0];
  const planId = psql(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goalId}, 1, 'active', '2026-11-16', 120) RETURNING id`).split('\n')[0];
  const mkTask = (title) => Number(psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${planId}, '2026-11-16', 45, '${title}', 'x', 'y') RETURNING id`).split('\n')[0]);
  const t1 = mkTask('Buổi 1');
  const t2 = mkTask('Buổi 2');
  const log = (task) => a.call('POST', '/logs', { taskId: task, status: 'Xong', minutes: 30 });

  section('Câu hỏi cuối buổi');
  const ses = await a.call('GET', `/quiz/session?task=${t1}`);
  const items = ses.json?.items ?? [];
  check('Nhiệm vụ 45 phút có 10 câu (hoặc hết câu của môn)', ses.status === 200 && items.length >= 1 && items.length <= 10, `${items.length} câu, status ${ses.status}`);
  check('Mỗi câu có đủ 4 lựa chọn', items.every((i) => i.options.length === 4));
  check('Câu hỏi gửi về trình duyệt không kèm đáp án và giải thích', items.every((i) => !('key' in i) && !('whyCorrect' in i) && !('whyWrong' in i)));
  // The test reads the keys from the database (the API no longer sends them before an answer is locked).
  for (const i of items) i.key = Number(psql(`SELECT key FROM quiz_item WHERE id = ${Number(i.id)}`));
  const again = await a.call('GET', `/quiz/session?task=${t1}`);
  check('Cùng nhiệm vụ thì cùng bộ câu (ổn định)', JSON.stringify(again.json.items.map((i) => i.id)) === JSON.stringify(items.map((i) => i.id)));
  const foreign = await b.call('GET', `/quiz/session?task=${t1}`);
  check('Người khác không lấy được câu hỏi của nhiệm vụ này → 404', foreign.status === 404);

  section('Chấm từng câu: đáp án chỉ trả về sau khi khóa câu trả lời');
  const probe = items[0];
  const firstWrong = (probe.key + 2) % 4;
  const c1 = await a.call('POST', '/quiz/check', { itemId: probe.id, choice: firstWrong });
  check('Trả lời sai → correct=false, có đáp án và giải thích', c1.status === 200 && c1.json.correct === false && c1.json.key === probe.key && !!c1.json.whyCorrect && !!c1.json.whyWrong, JSON.stringify(c1.json));
  const c2 = await a.call('POST', '/quiz/check', { itemId: probe.id, choice: probe.key });
  check('Đổi sang đáp án đúng trong ngày → vẫn giữ câu trả lời đầu tiên', c2.status === 200 && c2.json.choice === firstWrong && c2.json.correct === false && c2.json.locked === true, JSON.stringify(c2.json));
  const cBad = await a.call('POST', '/quiz/check', { itemId: probe.id, choice: 9 });
  check('Lựa chọn ngoài 0–3 → 400', cBad.status === 400);
  const cNone = await a.call('POST', '/quiz/check', { itemId: 999999, choice: 0 });
  check('Câu không tồn tại → 404', cNone.status === 404);
  const cAnon = await client().call('POST', '/quiz/check', { itemId: probe.id, choice: 0 });
  check('Chưa đăng nhập → 401', cAnon.status === 401);
  // Clear the probe so the day-1 scenario below grades the answers it sends.
  psql(`DELETE FROM quiz_check WHERE user_id = '${uidA}'`);

  const wrongChoice = (i) => (i.key + 1) % 4;
  const answersT1 = [
    { itemId: items[0].id, choice: items[0].key },
    { itemId: items[1].id, choice: items[1].key },
    { itemId: items[2].id, choice: wrongChoice(items[2]), hintUsed: true },
  ];

  section('Ngày 1: làm bài cuối buổi, có 1 câu sai');
  const bad = await a.call('POST', '/quiz/finish', { taskId: t1, kind: 'end_of_session', answers: [{ itemId: 999999, choice: 0 }] });
  check('Câu hỏi không tồn tại → 400', bad.status === 400);
  const dup = await a.call('POST', '/quiz/finish', { taskId: t1, kind: 'end_of_session', answers: [answersT1[0], answersT1[0]] });
  check('Một câu trả lời hai lần → 400', dup.status === 400);
  const badChoice = await a.call('POST', '/quiz/finish', { taskId: t1, kind: 'end_of_session', answers: [{ itemId: items[0].id, choice: 7 }] });
  check('Lựa chọn ngoài 0–3 → 400', badChoice.status === 400);
  const other = await b.call('POST', '/quiz/finish', { taskId: t1, kind: 'end_of_session', answers: answersT1 });
  check('Người khác nộp cho nhiệm vụ này → 404', other.status === 404);
  const fin = await a.call('POST', '/quiz/finish', { taskId: t1, kind: 'end_of_session', answers: answersT1 });
  check('Server tự chấm: 2 đúng, 1 sai', fin.status === 200 && fin.json.correct === 2 && fin.json.wrong === 1, JSON.stringify(fin.json));
  check('Câu sai vào hàng đợi làm lại (1 câu chờ)', fin.json?.pendingRedo === 1 && psql(`SELECT COUNT(*) FROM retest_item WHERE user_id = '${uidA}' AND status = 'pending' AND wrong_count = 1`) === '1');
  check('Có ghi 1 buổi và 3 lần trả lời, câu đã dùng gợi ý được đánh dấu', psql(`SELECT COUNT(*) FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id WHERE s.user_id = '${uidA}'`) === '3' && psql(`SELECT COUNT(*) FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id WHERE s.user_id = '${uidA}' AND a.hint_used`) === '1');
  const sameDay = await a.call('GET', `/quiz/retest?task=${t2}`);
  check('Cùng ngày thì chưa bị chặn (câu sai chỉ chặn từ ngày sau)', sameDay.status === 200 && sameDay.json.items.length === 0);
  const logToday = await log(t1);
  check('Cùng ngày vẫn ghi nhật ký được', logToday.status === 200 || logToday.status === 201, `status ${logToday.status}`);
  const sessionAfter = await a.call('GET', `/quiz/session?task=${t2}`);
  check('Câu đang chờ làm lại không bị ra lại trong bài mới', !sessionAfter.json.items.some((i) => i.id === items[2].id));

  section('Ngày 2: phải làm lại câu sai trước khi học nội dung mới');
  backdate(uidA, 1);
  const q = await a.call('GET', `/quiz/retest?task=${t2}`);
  check('Có đúng 1 câu phải làm lại, kèm đáp án và giải thích', q.json?.items?.length === 1 && q.json.items[0].id === items[2].id && q.json.items[0].wrongCount === 1, JSON.stringify(q.json?.items?.map((i) => i.id)));
  const blockedLog = await log(t2);
  check('Chưa làm lại thì ghi nhật ký buổi mới bị chặn → 409', blockedLog.status === 409, `${blockedLog.status} ${blockedLog.json?.message ?? ''}`);
  const blockedQuiz = await a.call('POST', '/quiz/finish', { taskId: t2, kind: 'end_of_session', answers: [{ itemId: items[0].id, choice: items[0].key }] });
  check('Chưa làm lại thì nộp bài cuối buổi mới cũng bị chặn → 409', blockedQuiz.status === 409);
  const notQueued = await a.call('POST', '/quiz/finish', { taskId: t2, kind: 'retest', answers: [{ itemId: items[0].id, choice: items[0].key }] });
  check('Làm lại một câu không nằm trong hàng đợi → 400', notQueued.status === 400);
  const redoWrong = await a.call('POST', '/quiz/finish', { taskId: t2, kind: 'retest', answers: [{ itemId: items[2].id, choice: wrongChoice(items[2]) }] });
  check('Làm lại mà vẫn sai: câu còn chờ, đếm sai lần 2', redoWrong.status === 200 && redoWrong.json.wrong === 1 && psql(`SELECT wrong_count || ':' || status FROM retest_item WHERE user_id = '${uidA}'`) === '2:pending');
  const unlocked = await log(t2);
  check('Đã làm lại (dù còn sai) thì hôm nay học được', unlocked.status === 200 || unlocked.status === 201, `status ${unlocked.status}`);
  const noReblock = await a.call('GET', `/quiz/retest?task=${t2}`);
  check('Trong ngày không bị bắt làm lại lần nữa', noReblock.json.items.length === 0);

  section('Ngày 3: sai lần thứ 3 thì thôi chặn');
  backdate(uidA, 1);
  const q3 = await a.call('GET', `/quiz/retest?task=${t2}`);
  check('Câu sai lần 2 vẫn phải làm lại vào ngày sau', q3.json.items.length === 1 && q3.json.items[0].wrongCount === 2);
  const third = await a.call('POST', '/quiz/finish', { taskId: t2, kind: 'retest', answers: [{ itemId: items[2].id, choice: wrongChoice(items[2]) }] });
  check('Sai lần 3 → escalated, không còn chờ', third.status === 200 && psql(`SELECT wrong_count || ':' || status FROM retest_item WHERE user_id = '${uidA}'`) === '3:escalated' && third.json.pendingRedo === 0);

  section('Làm đúng thì xoá khỏi hàng đợi');
  const ses2 = await a.call('GET', `/quiz/session?task=${t2}`);
  const it2 = ses2.json.items;
  for (const i of it2) i.key = Number(psql(`SELECT key FROM quiz_item WHERE id = ${Number(i.id)}`));
  // Lock a wrong answer through /quiz/check, then send the right one to /quiz/finish: the locked answer is graded.
  await a.call('POST', '/quiz/check', { itemId: it2[0].id, choice: wrongChoice(it2[0]) });
  const fin2 = await a.call('POST', '/quiz/finish', { taskId: t2, kind: 'end_of_session', answers: [{ itemId: it2[0].id, choice: it2[0].key }] });
  check('Đã khóa câu sai qua /quiz/check rồi gửi đáp án đúng → vẫn chấm sai, 1 câu chờ', fin2.status === 200 && fin2.json.correct === 0 && fin2.json.pendingRedo === 1, JSON.stringify(fin2.json));
  backdate(uidA, 1);
  const q4 = await a.call('GET', `/quiz/retest?task=${t2}`);
  check('Ngày sau phải làm lại câu đó', q4.json.items.length === 1 && q4.json.items[0].id === it2[0].id);

  section('Chặn mềm: bỏ qua làm lại phải có lý do (SES-07)');
  const noReason = await a.call('POST', '/quiz/retest/skip', { taskId: t2, reason: '  ' });
  check('Bỏ qua không lý do → 400', noReason.status === 400);
  const skipped = await a.call('POST', '/quiz/retest/skip', { taskId: t2, reason: 'Hôm nay chỉ có 20 phút' });
  check('Bỏ qua có lý do → mở khoá hôm nay', skipped.status === 200 && skipped.json.skipped === 1 && (await a.call('GET', `/quiz/retest?task=${t2}`)).json.items.length === 0);
  check('Lý do được lưu, câu vẫn chờ', psql(`SELECT status || ':' || skip_reason FROM retest_item WHERE user_id = '${uidA}' AND status = 'pending'`) === 'pending:Hôm nay chỉ có 20 phút');
  const otherSkip = await b.call('POST', '/quiz/retest/skip', { taskId: t2, reason: 'Thử bỏ qua hộ' });
  check('Người khác bỏ qua hộ → 404', otherSkip.status === 404);
  // Back to "not skipped" so the redo below runs as on the next day.
  psql(`UPDATE retest_item SET skipped_on = NULL WHERE user_id = '${uidA}'`);
  const ok = await a.call('POST', '/quiz/finish', { taskId: t2, kind: 'retest', answers: [{ itemId: it2[0].id, choice: it2[0].key }] });
  check('Làm lại đúng → cleared, hàng đợi trống', ok.status === 200 && ok.json.correct === 1 && ok.json.pendingRedo === 0 && psql(`SELECT COUNT(*) FROM retest_item WHERE user_id = '${uidA}' AND status = 'cleared'`) === '1');
  const free = await log(t2);
  check('Sau đó học bình thường', free.status === 200 || free.status === 201);

  section('Người khác không bị ảnh hưởng');
  const bq = await b.call('GET', `/quiz/retest?task=${t1}`);
  check('B (không có nhiệm vụ này) không thấy hàng đợi của A', bq.status === 404);

  section('Tải bộ câu hỏi lên');
  {
  const t3 = mkTask('Buổi 3');
  const csv = ['Câu hỏi,A,B,C,D,Đáp án,Giải thích', ...Array.from({ length: 12 }, (_, i) => `Câu hỏi tự soạn số ${i + 1} của sinh viên?,đúng ${i},sai 1,sai 2,sai 3,A,Vì đúng ${i}`), 'Câu hỏng thiếu đáp án,1,2,3,4,'].join('\n');
  const up = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo-cau-hoi.csv', content: csv });
  check('Tải 12 câu hợp lệ, báo 1 dòng lỗi', up.status === 200 && up.json.added === 12 && up.json.rejected === 1 && up.json.errors[0].row === 14, JSON.stringify(up.json));
  const reup = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo-cau-hoi.csv', content: csv });
  check('Tải lại cùng file không nhân đôi câu', reup.status === 200 && reup.json.added === 0 && reup.json.total === 12);
  const mine = await a.call('GET', `/quiz/session?task=${t3}`);
  const origins = psql(`SELECT string_agg(origin, ',') FROM quiz_item WHERE id IN (${mine.json.items.map((i) => Number(i.id)).join(',')})`).split(',');
  check('Bài 10 câu lấy 10 câu của sinh viên trước, không gắn nhãn AI', mine.json.items.length === 10 && origins.every((o) => o === 'provided') && mine.json.items.every((i) => i.generated === false));
  const bOwn = await b.call('POST', '/study/bank', { course: 'csdl', filename: 'x.csv', content: csv });
  const bSession = psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uidB}' AND origin = 'provided'`);
  check('Câu tải lên chỉ của người tải (B tải riêng, A vẫn 12)', bOwn.status === 200 && bSession === '12' && psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uidA}' AND origin = 'provided'`) === '12');
  const empty = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'x.csv', content: '   ' });
  check('File rỗng → 400', empty.status === 400);
  const all3 = mine.json.items.map((i, k) => ({ itemId: Number(i.id), choice: k % 4 }));
  const fin = await a.call('POST', '/quiz/finish', { taskId: t3, kind: 'end_of_session', answers: all3 });
  check('Lưu được bài 10 câu', fin.status === 200 || fin.status === 201, JSON.stringify(fin.json));
  const del = await a.call('DELETE', '/study/bank?course=csdl');
  check('Xoá bộ câu đã tải', del.status === 200 && del.json.deleted === 12 && psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uidA}' AND origin = 'provided'`) === '0');
  }
}

main()
  .catch((e) => {
    console.error(e);
    out.push('', `LỖI: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    writeFileSync(process.env.QUIZ_LOG || root('docs/quiz-tests.log'), out.join('\n') + '\n', 'utf8');
  });
