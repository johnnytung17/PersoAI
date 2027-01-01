// "Your data": download a copy, delete the account; also the profile check on saving and the limit on wrong passwords.
// Run: node backend/scripts/account-tests.mjs   (needs backend :4000 (API=...), ai-service :5000 and PostgreSQL in Docker `persoai-postgres`)
// No LLM call. Creates two throwaway accounts and removes only those.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { aiKey } = createRequire(import.meta.url)('../dist/llm/ai-service.js');

const API = process.env.API || 'http://localhost:4000';
const PY = process.env.PY_URL || 'http://localhost:5000';
const STAMP = Date.now();
const [EA, EB] = ['a', 'b'].map((x) => `account-test-${x}-${STAMP}@example.test`);
const PASSWORD = 'matkhau-thu-123';
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
}
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', 'persoai', '-qAt', '-c', sql], { encoding: 'utf8' }).trim();
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`${API}/api${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie }, body: body && JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) if (c.startsWith('persoai_session=')) cookie = c.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  };
}
const field = (key, value) => ({ key, value, source: 'Tự nhập' });

try {
  const a = client();
  const b = client();
  const reg = (c, email, role) => c('POST', '/auth/register', { email, password: PASSWORD, displayName: `Thử ${role}`, consent: true, role });
  const ua = (await reg(a, EA, 'student')).json.user.id;
  const ub = (await reg(b, EB, 'mentor')).json.user.id;

  const words = await a('POST', '/profile', { fields: [field('weekly_budget_min', '4 tiếng')] });
  check('Hồ sơ: "4 tiếng" ở trường phút → 400, nêu tên trường', words.status === 400 && words.json.message.includes('Số phút tự học mỗi tuần'), JSON.stringify(words.json));
  check('Hồ sơ: 10 phút/tuần → 400', (await a('POST', '/profile', { fields: [field('weekly_budget_min', '10')] })).status === 400);
  check('…không tạo phiên bản nào', psql(`SELECT COUNT(*) FROM profile_version WHERE user_id = '${ua}'`) === '0');
  const saved = await a('POST', '/profile', { sourceText: 'Lời kể gốc', fields: [field('weekly_budget_min', '180,5')] });
  check('Hồ sơ hợp lệ → lưu số ở dạng chuẩn', saved.status === 201 && saved.json.fields.find((f) => f.key === 'weekly_budget_min').value === '180.5', JSON.stringify(saved.json).slice(0, 200));
  const none = await a('POST', '/profile/check', { fields: [field('work_hours_week', 'Không có')] });
  check('Giờ làm thêm "Không có" được nhận', none.json.issues.length === 0, JSON.stringify(none.json));
  const edited = await a('POST', '/profile', { fields: [field('weekly_budget_min', '240')] });
  check('Sửa hồ sơ không làm mất lời kể ở khảo sát', edited.json.version === 2 && edited.json.sourceText === 'Lời kể gốc', edited.json.sourceText);

  // Rows in every part of the schema that points at an account, a course or a plan.
  const course = (await a('POST', '/courses', { name: 'Môn thử tài khoản' })).json.id;
  const text = 'Khái niệm cung và cầu trong kinh tế học vi mô. '.repeat(30);
  const doc = await a('POST', `/documents?course=${course}`, { name: 'thu-tai-khoan.txt', kind: 'Tài liệu môn', size: text.length, contentB64: Buffer.from(text).toString('base64') });
  const chunks = async () => (await (await fetch(`${PY}/ingest?owner=${ua}&course=${course}`, { headers: { 'X-AI-Key': aiKey() } })).json()).documents.length;
  check('Tài liệu đã vào chỉ mục', doc.status === 201 && (await chunks()) === 1, JSON.stringify(doc.json).slice(0, 200));
  psql(`DO $$ DECLARE g INT; p INT; p2 INT; t INT; tp INT; r INT; d INT; pv INT; s INT; i INT; th INT; l INT; BEGIN
    SELECT id INTO pv FROM profile_version WHERE user_id = '${ua}' LIMIT 1;
    INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${ua}', '${course}', 'Thử', '2026-12-31', 'high') RETURNING id INTO g;
    INSERT INTO topic (course_id, owner_id, name, source) VALUES ('${course}', '${ua}', 'Cung cầu', 'confirmed') RETURNING id INTO tp;
    INSERT INTO direction_session (goal_id, questions, options) VALUES (g, '[]', '[]') RETURNING id INTO d;
    INSERT INTO roadmap (goal_id, direction_id, profile_version_id, version, status, start_date, end_date) VALUES (g, d, pv, 1, 'active', '2026-11-02', '2026-12-01');
    INSERT INTO plan (goal_id, version, status, week_start, budget_minutes, profile_version_id) VALUES (g, 1, 'superseded', '2026-11-02', 300, pv) RETURNING id INTO p;
    INSERT INTO plan (goal_id, version, status, week_start, budget_minutes, parent_id) VALUES (g, 2, 'active', '2026-11-02', 300, p) RETURNING id INTO p2;
    INSERT INTO task (plan_id, date, minutes, title, output, done_criterion, topic_id) VALUES (p2, '2026-11-06', 30, 'Đọc', 'x', 'x', tp) RETURNING id INTO t;
    INSERT INTO study_log (task_id, user_id, date, minutes, status, note) VALUES (t, '${ua}', '2026-11-06', 25, 'done', 'ghi chú riêng');
    INSERT INTO report (user_id, course_id, period_start, period_end, plan_id, snapshot, narrative, version) VALUES ('${ua}', '${course}', '2026-11-02', '2026-11-08', p2, '{}', 'x', 1) RETURNING id INTO r;
    INSERT INTO suggestion (report_id, title, reason, evidence_ids, diff, target, base_version_id, new_plan_id) VALUES (r, 's', 'r', '{}', '{}', 'plan', p, p2);
    INSERT INTO quiz_item (user_id, course_id, stem, options, key, topic_id) VALUES ('${ua}', '${course}', 'Câu hỏi thử', '["a","b","c","d"]', 0, tp) RETURNING id INTO i;
    INSERT INTO quiz_session (user_id, task_id, kind, planned_items) VALUES ('${ua}', t, 'end_of_session', 1) RETURNING id INTO s;
    INSERT INTO quiz_attempt (session_id, item_id, choice, correct) VALUES (s, i, 1, false);
    INSERT INTO review_card (user_id, item_id, course_id, due_on) VALUES ('${ua}', i, '${course}', '2026-11-07');
    INSERT INTO chat_thread (user_id, course_id) VALUES ('${ua}', '${course}') RETURNING id INTO th;
    INSERT INTO interaction (user_id, task_id, thread_id, question, answer, cited_chunk_ids, config, latency_ms) VALUES ('${ua}', t, th, 'Cung là gì?', 'x', '{}', '{}', 1);
    INSERT INTO mentor_link (mentor_id, student_id, status) VALUES ('${ub}', '${ua}', 'accepted') RETURNING id INTO l;
    INSERT INTO mentor_message (link_id, sender_id, body) VALUES (l, '${ua}', 'Em chào thầy'), (l, '${ub}', 'Chào em');
    INSERT INTO notification (user_id, kind, title, body, sender_id) VALUES ('${ub}', 'mentor_request', 'Thử student', 'x', '${ua}');
    INSERT INTO llm_call_log (user_id, purpose, model, tokens_in, tokens_out, cost_usd, cache_hit) VALUES ('${ua}', 'thu-${STAMP}', 'x', 1, 1, 0, false);
  END $$`);

  // The profile has no strengths/weaknesses and (for this check) no budget: the roadmap asks for them.
  psql(`UPDATE profile_version SET data = data - 'weekly_budget_min' WHERE user_id = '${ua}'`);
  const ask = await a('POST', `/roadmap/directions?course=${course}`, { answers: { weekly_budget_min: '4 tiếng', weaknesses: 'x', strengths: 'x' } });
  check('Lộ trình: trả lời "4 tiếng" → 400, không hiểu thành 4 phút', ask.status === 400 && ask.json.message.includes('240'), JSON.stringify(ask.json));
  psql(`WITH n AS (INSERT INTO notification (user_id, kind, title, body, sender_id) VALUES ('${ub}', 'mentor_nudge', 'Lời nhắc từ Thử student', 'x', '${ua}') RETURNING id)
    INSERT INTO email_outbox (user_id, notification_id, to_email, subject, body) SELECT '${ub}', id, '${EB}', 'Lời nhắc từ Thử student', 'x' FROM n`);

  check('Chưa đăng nhập → 401', (await client()('GET', '/account/export')).status === 401 && (await client()('POST', '/account/delete', { password: PASSWORD })).status === 401);
  const ex = await a('GET', '/account/export');
  const d = ex.json;
  check('Tải dữ liệu: đủ các phần', ex.status === 200 && d.account.email === EA && d.profileVersions.length === 2 && d.tasks.length === 1 && d.studyLogs[0].note === 'ghi chú riêng' && d.questionsAsked.length === 1 && d.quizAnswers.length === 1 && d.mentorMessages.length === 2 && d.weeklyReports.length === 1 && d.documents.length === 1, JSON.stringify(d).slice(0, 400));
  check('…không có mật khẩu hay mã băm', !/password|_hash|\$2[aby]\$/.test(JSON.stringify(d)));
  const eb = (await b('GET', '/account/export')).json;
  check('…người khác không thấy dữ liệu của mình', eb.tasks.length === 0 && eb.studyLogs.length === 0 && !JSON.stringify(eb).includes(EA) && eb.mentorMessages.length === 2);

  const bad = await a('POST', '/account/delete', { password: 'sai-mat-khau' });
  check('Xoá với mật khẩu sai → 400, tài khoản còn nguyên', bad.status === 400 && (await a('GET', '/auth/me')).status === 200);
  check('Xoá không gửi mật khẩu → 400', (await a('POST', '/account/delete', {})).status === 400);
  const other = client();
  await other('POST', '/auth/login', { email: EA, password: PASSWORD });
  const del = await a('POST', '/account/delete', { password: PASSWORD });
  check('Xoá với mật khẩu đúng', del.status === 200 && del.json.ok === true, JSON.stringify(del));
  check('…phiên đăng nhập kết thúc', (await a('GET', '/auth/me')).status === 401);
  check('…phiên trên máy khác cũng hết hiệu lực', (await other('GET', '/auth/me')).status === 401 && (await other('GET', '/account/export')).status === 401);
  check('…không đăng nhập lại được', (await client()('POST', '/auth/login', { email: EA, password: PASSWORD })).status === 401);
  const columns = psql(`SELECT string_agg(format('SELECT count(*) AS n FROM %I WHERE %I = ''${ua}''', table_name, column_name), ' UNION ALL ') FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name IN ('user_id', 'owner_id', 'sender_id', 'mentor_id', 'student_id')`);
  check('…không bảng nào còn dòng của tài khoản', psql(`SELECT SUM(n) FROM (${columns}) x`) === '0');
  check('…môn, chủ đề, tin nhắn hai phía đã xoá', psql(`SELECT (SELECT COUNT(*) FROM course WHERE id = '${course}') + (SELECT COUNT(*) FROM topic WHERE course_id = '${course}') + (SELECT COUNT(*) FROM mentor_message WHERE sender_id = '${ub}')`) === '0');
  check('…tài liệu đã rời chỉ mục', (await chunks()) === 0);
  check('…số liệu chi phí AI còn lại không gắn với ai', psql(`SELECT COUNT(*) FROM llm_call_log WHERE purpose = 'thu-${STAMP}' AND user_id IS NULL`) === '1');
  check('…thông báo và email gửi người khác không còn tên', psql(`SELECT (SELECT COUNT(*) FROM email_outbox WHERE user_id = '${ub}') + (SELECT COUNT(*) FROM notification WHERE user_id = '${ub}')`) === '0');
  check('Tài khoản khác không bị ảnh hưởng', (await b('GET', '/auth/me')).status === 200);

  const codes = [];
  for (let i = 0; i < 9; i++) codes.push((await client()('POST', '/auth/login', { email: EB, password: 'sai' })).status);
  check('Sai mật khẩu 8 lần → lần 9 bị chặn (429)', codes.slice(0, 8).every((c) => c === 401) && codes[8] === 429, codes.join(' '));
  check('…mật khẩu đúng cũng phải chờ', (await client()('POST', '/auth/login', { email: EB, password: PASSWORD })).status === 429);
  check('…xoá tài khoản cũng bị chặn theo', (await b('POST', '/account/delete', { password: PASSWORD })).status === 429);
} catch (e) {
  check('Chạy hết kịch bản', false, e.stack);
} finally {
  psql(`DELETE FROM llm_call_log WHERE purpose = 'thu-${STAMP}'; DELETE FROM app_user WHERE email IN ('${EA}', '${EB}')`);
  check('Đã xoá tài khoản thử', psql(`SELECT COUNT(*) FROM app_user WHERE email IN ('${EA}', '${EB}')`) === '0');
}
console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
process.exitCode = fail ? 1 : 0;
