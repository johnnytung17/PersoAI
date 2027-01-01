// Practice from the student's documents (20/12): topics, generated quizzes, redo, strengths/weaknesses, cited answers.
// Uses a course other than CSDL, so it also checks that no CSDL content leaks into another course.
// Run: node scripts/study-tests.mjs            (needs backend :4000, ai-service :5000 with an API key, PostgreSQL in Docker `persoai-postgres`)
//      PDF=<file> node scripts/study-tests.mjs (same content as a 5-page PDF: also checks exact page numbers and page images)
// It calls Claude for real (a few cents). Writes docs/study-tests.log. Registers two throwaway accounts (study-test-*@example.test) and
// deletes them, their document and its index at the end. Other users' data is never touched.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const PASSWORD = 'matkhau-thu-123';
const EMAIL = (x) => `study-test-${STAMP}-${x}@example.test`;
const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const PDF = process.env.PDF;
const TEXT = `Cầu và cung
Lượng cầu là số lượng hàng hoá mà người mua muốn mua và có khả năng mua ở mỗi mức giá. Luật cầu phát biểu rằng khi các yếu tố khác không đổi, giá của hàng hoá tăng thì lượng cầu giảm. Luật cung phát biểu rằng khi giá tăng thì lượng cung tăng. Thu nhập, thị hiếu và giá hàng hoá liên quan thay đổi làm cả đường cầu dịch chuyển.

Cân bằng thị trường
Giá cân bằng là mức giá mà tại đó lượng cung bằng lượng cầu. Nếu giá thị trường cao hơn giá cân bằng thì xảy ra dư thừa, người bán hạ giá để bán hết hàng. Nếu giá thị trường thấp hơn giá cân bằng thì xảy ra thiếu hụt, giá có xu hướng tăng lên.

Giá trần và giá sàn
Giá trần là mức giá tối đa do nhà nước quy định. Giá trần chỉ có tác dụng khi thấp hơn giá cân bằng, và khi đó gây ra thiếu hụt hàng hoá. Giá sàn là mức giá tối thiểu do nhà nước quy định. Giá sàn chỉ có tác dụng khi cao hơn giá cân bằng, và khi đó gây ra dư thừa hàng hoá. Tiền lương tối thiểu là một giá sàn trên thị trường lao động.

Độ co giãn của cầu theo giá
Độ co giãn của cầu theo giá đo phần trăm thay đổi của lượng cầu khi giá thay đổi một phần trăm. Khi cầu kém co giãn, tăng giá làm tổng doanh thu tăng. Khi cầu co giãn, tăng giá làm tổng doanh thu giảm. Hàng hoá có nhiều mặt hàng thay thế gần gũi thường có cầu co giãn hơn.
`;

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
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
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
  out.push(`Study tests — ${new Date().toISOString()} — ${API} — ${PDF ? 'PDF' : 'TXT'}`);
  const a = client();
  const b = client();
  const ra = await a.call('POST', '/auth/register', { email: EMAIL('a'), password: PASSWORD, displayName: 'Thử A', consent: true });
  const rb = await b.call('POST', '/auth/register', { email: EMAIL('b'), password: PASSWORD, displayName: 'Thử B', consent: true });
  check('Tạo 2 tài khoản thử', ra.status === 201 && rb.status === 201);
  const uid = ra.json?.user?.id;
  if (!uid || !rb.json?.user?.id) throw new Error('Không tạo được tài khoản thử; dừng.');
  const created = {};
  try {
    await body(a, b, uid, created);
  } finally {
    // The document goes first, through the API: that also removes its chunks from ai-service's index.
    for (const d of created.course ? ((await a.call('GET', `/documents?course=${created.course}`)).json ?? []) : []) if (Number(d.id)) await a.call('DELETE', `/documents/${d.id}`);
    psql(`DELETE FROM app_user WHERE email LIKE 'study-test-${STAMP}-%@example.test'`);
    check(
      'Đã xoá tài khoản thử và dữ liệu đi kèm',
      psql(`SELECT (SELECT COUNT(*) FROM app_user WHERE id = '${uid}') + (SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uid}') + (SELECT COUNT(*) FROM topic WHERE owner_id = '${uid}') + (SELECT COUNT(*) FROM topic_source WHERE user_id = '${uid}')`) === '0',
    );
  }
  out.push('', `Tổng: ${pass}/${pass + fail} đạt`);
  writeFileSync(root('docs/study-tests.log'), out.join('\n') + '\n');
  console.log(`Tổng: ${pass}/${pass + fail} đạt`);
  process.exitCode = fail ? 1 : 0;
}

const words = (s) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function body(a, b, uid, created) {
  section('Môn khác CSDL và tài liệu riêng');
  const add = await a.call('POST', '/courses', { name: 'Kinh tế vi mô thử' });
  const course = (created.course = add.json?.id);
  check('Tạo môn', !!course && course !== 'csdl', JSON.stringify(add.json)?.slice(0, 120));
  const q = `?course=${course}`;
  const empty = await a.call('GET', `/study/overview${q}`);
  check('Chưa có tài liệu → danh sách rỗng, không có tài liệu CSDL', empty.status === 200 && empty.json.documents.length === 0 && empty.json.insights.topics.length === 0);
  const noDoc = await a.call('POST', '/study/quiz', { course, documentIds: [1], count: 5 });
  check('Chưa có tài liệu mà tạo câu hỏi → 400', noDoc.status === 400, noDoc.json?.message);
  const name = PDF ? 'kinh-te-thu.pdf' : 'kinh-te-thu.txt';
  const bytes = PDF ? readFileSync(PDF) : Buffer.from(TEXT, 'utf8');
  const up = await a.call('POST', `/documents${q}`, { name, kind: 'Tài liệu môn', size: bytes.length, contentB64: bytes.toString('base64') });
  const ov0 = await a.call('GET', `/study/overview${q}`);
  const doc = ov0.json?.documents?.[0];
  check('Tải tài liệu lên', !!doc && doc.name === name && doc.topics === 0, JSON.stringify(up.json)?.slice(0, 200));
  if (!doc) return;

  section('Tạo câu hỏi từ tài liệu (gọi Claude thật)');
  const t0 = Date.now();
  const gen = await a.call('POST', '/study/quiz', { course, documentIds: [doc.id], count: 5 });
  const items = gen.json?.items ?? [];
  check('Tạo được câu hỏi', gen.status === 200 && items.length >= 3 && gen.json.requested === 5, `${items.length}/5 câu, ${((Date.now() - t0) / 1000).toFixed(1)} s, status ${gen.status} ${gen.json?.message ?? ''}`);
  if (!items.length) return;
  check('Câu hỏi gửi về không kèm đáp án, giải thích hay đoạn trích', items.every((i) => !('key' in i) && !('whyCorrect' in i) && !JSON.stringify(i).includes('quote')));
  check('Nguồn hiện tên tài liệu', items.every((i) => i.source.startsWith(name)), items[0].source);
  const rows = JSON.parse(psql(`SELECT json_agg(json_build_object('id', id, 'key', key, 'topic', topic_id, 'origin', origin, 'why', why_wrong, 'source', source, 'stem', stem, 'options', options) ORDER BY id) FROM quiz_item WHERE user_id = '${uid}'`));
  for (const r of rows) out.push(`      [${r.source.page ?? r.source.pages}] ${r.stem}`, ...r.options.map((o, i) => `        ${i === r.key ? '*' : '-'} ${o}`), `        “${r.source.quote}”`);
  check('Mỗi câu có đủ chủ đề, 3 giải thích đáp án sai, nguồn gắn đúng tài liệu', rows.every((r) => r.topic && r.why.length === 3 && r.source.documentId === doc.id && r.origin === 'generated'));
  if (!PDF) check('Đoạn trích của mọi câu có nguyên văn trong tài liệu', rows.every((r) => words(TEXT).includes(words(r.source.quote))));
  else check('Mọi câu có số trang chính xác (2–5)', rows.every((r) => r.source.page >= 2 && r.source.page <= 5), rows.map((r) => r.source.page).join(', '));
  const ov1 = (await a.call('GET', `/study/overview${q}`)).json;
  check('Chủ đề lấy từ tài liệu, ban đầu đều "chưa luyện"', ov1.insights.topics.length >= 2 && ov1.insights.topics.every((t) => t.level === 'untested' && t.topicId), ov1.insights.topics.map((t) => t.topic).join(' | '));
  check('Đếm lượt tạo', ov1.quota.used === 1);

  section('Quyền truy cập');
  check('Người khác dùng tài liệu này → bị chặn', [400, 404].includes((await b.call('POST', '/study/quiz', { course, documentIds: [doc.id] })).status));
  check('Người khác xem đáp án câu hỏi → 404', (await b.call('POST', '/quiz/check', { itemId: items[0].id, choice: 0 })).status === 404);
  check('Người khác báo lỗi câu hỏi → 404', (await b.call('POST', '/study/flag', { itemId: items[0].id })).status === 404);
  check('Người khác nộp câu trả lời → bị chặn', (await b.call('POST', '/study/finish', { answers: [{ itemId: items[0].id, choice: 0 }] })).status >= 400);
  check('Chưa đăng nhập → 401', (await client().call('GET', '/study/overview')).status === 401);

  section('Làm bài: nguồn chỉ hiện sau khi khoá câu trả lời');
  const keyOf = (id) => rows.find((r) => String(r.id) === String(id)).key;
  const wrongId = items[0].id;
  const choice = (id, right) => (right ? keyOf(id) : (keyOf(id) + 1) % 4);
  const c = await a.call('POST', '/quiz/check', { itemId: wrongId, choice: choice(wrongId, false) });
  check('Chấm câu sai → có giải thích và đoạn trích nguồn', c.json?.correct === false && !!c.json.whyWrong && !!c.json.source?.quote && c.json.source.documentId === doc.id);
  if (PDF) {
    const img = await a.call('GET', `/documents/${doc.id}/page/${c.json.source.page}`);
    check('Mở được ảnh trang nguồn', img.status === 200);
  }
  const answers = items.map((i) => ({ itemId: Number(i.id), choice: choice(i.id, i.id !== wrongId) }));
  const cheat = answers.map((x) => ({ ...x, choice: keyOf(x.itemId) }));
  const fin = await a.call('POST', '/study/finish', { course, answers: cheat });
  check('Lưu kết quả; câu đã khoá không đổi lại thành đúng được', fin.status === 200 && fin.json.wrong === 1 && fin.json.correct === items.length - 1, JSON.stringify(fin.json)?.slice(0, 160));
  const sentAgain = await a.call('POST', '/study/finish', { course, answers });
  check('Nộp lại cùng bài trong ngày → trả kết quả cũ, không tính hai lần', sentAgain.status < 300 && sentAgain.json.results.length === answers.length && Number(psql(`SELECT COUNT(*) FROM quiz_session WHERE user_id = '${uid}' AND kind = 'practice'`)) === 1, JSON.stringify(sentAgain.json));

  section('Điểm mạnh / yếu và làm lại');
  const ov2 = (await a.call('GET', `/study/overview${q}`)).json;
  const total = ov2.insights.topics.reduce((n, t) => n + t.quiz.total, 0);
  const right = ov2.insights.topics.reduce((n, t) => n + t.quiz.correct, 0);
  check('Số câu đúng/tổng theo chủ đề khớp bài vừa làm', total === items.length && right === items.length - 1, `${right}/${total}`);
  check('Câu vừa sai chưa làm lại được trong ngày', ov2.redo === 0);
  const goal = psql(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${course}', 'Thử', '2026-12-31', 'high') RETURNING id`).split('\n')[0];
  const plan = psql(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '2026-11-02', 120) RETURNING id`).split('\n')[0];
  const task = Number(psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion, material) VALUES (${plan}, '2026-11-05', 45, 'Buổi thử', 'x', 'y', '${name}') RETURNING id`).split('\n')[0]);
  psql(`UPDATE retest_item SET created_at = created_at - interval '1 day' WHERE user_id = '${uid}'; UPDATE review_card SET due_on = due_on - 1 WHERE user_id = '${uid}'; UPDATE quiz_check SET day = day - 1 WHERE user_id = '${uid}'; UPDATE quiz_attempt a SET created_at = a.created_at - interval '1 day' FROM quiz_session s WHERE s.id = a.session_id AND s.user_id = '${uid}'`);
  const rt = await a.call('GET', `/quiz/retest?task=${task}`);
  check('Câu sai khi luyện tự do không chặn buổi học', rt.status === 200 && (rt.json.items ?? []).length === 0, JSON.stringify(rt.json)?.slice(0, 120));
  const redo = await a.call('GET', `/study/redo${q}`);
  check('Hôm sau: câu sai nằm trong danh sách làm lại', redo.json?.items?.length === 1 && redo.json.items[0].id === wrongId);
  const ok = await a.call('POST', '/study/finish', { course, answers: [{ itemId: Number(wrongId), choice: keyOf(wrongId) }] });
  check('Làm lại đúng → ra khỏi danh sách', ok.json?.correct === 1 && (await a.call('GET', `/study/redo${q}`)).json.items.length === 0 && psql(`SELECT status FROM retest_item WHERE user_id = '${uid}'`) === 'cleared');
  const fl = await a.call('POST', '/study/flag', { itemId: Number(items[1].id) });
  const ov3 = (await a.call('GET', `/study/overview${q}`)).json;
  check('Báo lỗi câu hỏi → không còn tính vào thống kê', fl.status === 200 && ov3.insights.topics.reduce((n, t) => n + t.quiz.total, 0) === items.length, JSON.stringify(fl.json));

  section('Cuối buổi học của nhiệm vụ');
  const ses = (await a.call('GET', `/quiz/session?task=${task}`)).json;
  const own = new Set(rows.map((r) => String(r.id)));
  check('Bài cuối buổi chỉ lấy câu của môn này', ses.items.length > 0 && ses.items.every((i) => own.has(i.id)));
  psql(`UPDATE quiz_item SET status = 'flagged' WHERE user_id = '${uid}'`);
  const none = (await a.call('GET', `/quiz/session?task=${task}`)).json;
  check('Hết câu → không mượn câu CSDL, mời tạo từ tài liệu', none.items.length === 0 && none.canGenerate === true);
  const forTask = await a.call('POST', '/study/quiz', { taskId: task });
  check('Tạo câu hỏi cho nhiệm vụ (45 phút → 10 câu)', forTask.status === 200 && forTask.json.requested === 10 && forTask.json.items.length >= 1, `${forTask.json?.items?.length} câu ${forTask.json?.message ?? ''}`);
  const topic = ov3.insights.topics[0];
  const one = await a.call('POST', '/study/quiz', { course, topicIds: [topic.topicId], count: 1 });
  check('Luyện riêng một chủ đề', one.status === 200 && one.json.items.every((i) => i.topic === topic.topic), `${topic.topic} → ${one.json?.items?.map((i) => i.topic).join() ?? one.json?.message}`);

  section('Hỏi đáp có trích nguồn');
  const ans = (await a.call('POST', '/qa/ask', { question: 'Khi nào giá trần gây ra thiếu hụt hàng hoá?', taskId: 't0', course })).json;
  out.push(`      ${ans?.answer}`);
  check('Trả lời từ tài liệu của môn', ans && !ans.refusal && !ans.fallback && ans.sources.length > 0 && ans.sources.every((s) => s.doc === name && s.documentId === doc.id));
  check('Mỗi ý có nguồn và đoạn trích riêng', ans.extended || (ans.points?.length > 0 && ans.points.every((p) => p.cite.length && p.cite.every((t) => p.focus?.[t]?.text))));
  if (PDF) {
    const pages = [...ans.sources.map((s) => s.focus?.page), ...(ans.points ?? []).flatMap((p) => Object.values(p.focus ?? {}).map((f) => f.page))];
    check('Có trỏ tới trang 4 (trang nói về giá trần)', pages.includes(4), pages.join(', '));
  }
  const off = (await a.call('POST', '/qa/ask', { question: 'Mệnh đề HAVING khác WHERE thế nào?', taskId: 't0', course })).json;
  check('Câu thuộc môn CSDL hỏi trong môn này → từ chối', off?.refusal === true, off?.answer?.slice(0, 100));

  section('Giới hạn và xoá tài liệu');
  psql(`INSERT INTO llm_call_log (user_id, purpose, model, tokens_in, tokens_out, cost_usd) SELECT '${uid}', 'quiz_generate', 'test', 0, 0, 0 FROM generate_series(1, 20)`);
  check('Quá 20 lượt trong 24 giờ → 429', (await a.call('POST', '/study/quiz', { course, documentIds: [doc.id] })).status === 429);
  const del = await a.call('DELETE', `/documents/${doc.id}`);
  const ov4 = (await a.call('GET', `/study/overview${q}`)).json;
  check('Xoá tài liệu → chủ đề không còn gắn tài liệu, kết quả cũ vẫn giữ', del.status < 300 && ov4.documents.length === 0 && ov4.insights.topics.every((t) => t.topicId === null));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
