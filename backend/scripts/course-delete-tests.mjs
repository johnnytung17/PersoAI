// Deleting courses (one or several) with everything the student has in them.
// Run: npm run build && PORT=4100 DEMO_TODAY=2026-11-05 node dist/main.js  (another shell)  then  API=http://localhost:4100 node scripts/course-delete-tests.mjs
// Needs PostgreSQL in Docker `persoai-postgres` for set-up checks and clean-up.
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const EMAILS = [`course-del-a-${STAMP}@example.test`, `course-del-b-${STAMP}@example.test`];
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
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
      if (set) cookie = set.split(';')[0];
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    },
  };
}
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-U', 'persoai', '-d', 'persoai', '-At', '-c', sql], { encoding: 'utf8' }).trim();
const deadline = new Date(Date.now() + 28 * 864e5).toISOString().slice(0, 10);

try {
  const a = client();
  const b = client();
  await a.call('POST', '/auth/register', { email: EMAILS[0], password: 'matkhau-thu-123', displayName: 'A', consent: true });
  await b.call('POST', '/auth/register', { email: EMAILS[1], password: 'matkhau-thu-123', displayName: 'B', consent: true });
  const uid = (e) => psql(`SELECT id FROM app_user WHERE email = '${e}'`);
  const [ua, ub] = [uid(EMAILS[0]), uid(EMAILS[1])];

  const sharedBefore = Number(psql(`SELECT COUNT(*) FROM document WHERE owner_id IS NULL AND course_id = 'csdl'`));
  const ids = [];
  for (const name of ['Marketing căn bản', 'Kinh tế vi mô', 'Quản trị học']) ids.push((await a.call('POST', '/courses', { name })).json.id);
  const csdl = await a.call('POST', '/courses', { name: 'CSDL' });
  check('Có 3 môn riêng + môn có sẵn CSDL', csdl.json.courses.length === 4);
  for (const id of ids) {
    const g = await a.call('POST', `/goals?course=${id}`, { output: 'Hiểu các khái niệm chính', deadline, priority: 'Trung bình' });
    check(`Thêm mục tiêu cho ${id}`, g.status === 201, JSON.stringify(g.json).slice(0, 80));
  }
  // Rows in tables that point at the course without cascade.
  psql(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${ua}', '${ids[0]}', 'x.txt', 'course', 'failed')`);
  psql(`INSERT INTO topic (course_id, owner_id, name, source) VALUES ('${ids[0]}', '${ua}', 't', 'confirmed')`);
  psql(`INSERT INTO chat_thread (user_id, course_id) VALUES ('${ua}', '${ids[0]}')`);
  psql(`INSERT INTO quiz_item (user_id, course_id, stem, options, key) VALUES ('${ua}', '${ids[0]}', 's', '["a","b","c","d"]', 0)`);
  await a.call('POST', '/goals?course=csdl', { output: 'Nắm SQL', deadline, priority: 'Cao' });

  check('Người khác không xoá được môn của mình (404)', (await b.call('POST', '/courses/delete', { ids: [ids[0]] })).status === 404);
  check('Danh sách rỗng bị từ chối (400)', (await a.call('POST', '/courses/delete', { ids: [] })).status === 400);
  check('Id lạ trong danh sách → không xoá gì (404)', (await a.call('POST', '/courses/delete', { ids: [ids[0], 'khong-co'] })).status === 404);
  check('…và môn vẫn còn', psql(`SELECT COUNT(*) FROM course WHERE id = '${ids[0]}'`) === '1');

  const one = await a.call('DELETE', `/courses/${ids[0]}`);
  check('Xoá một môn', one.status === 200 && one.json.deleted === 1 && !one.json.courses.some((c) => c.id === ids[0]));
  check('Dữ liệu của môn bị xoá theo', psql(`SELECT (SELECT COUNT(*) FROM goal WHERE course_id='${ids[0]}') + (SELECT COUNT(*) FROM document WHERE course_id='${ids[0]}') + (SELECT COUNT(*) FROM topic WHERE course_id='${ids[0]}') + (SELECT COUNT(*) FROM chat_thread WHERE course_id='${ids[0]}') + (SELECT COUNT(*) FROM quiz_item WHERE course_id='${ids[0]}') + (SELECT COUNT(*) FROM course WHERE id='${ids[0]}')`) === '0');

  const many = await a.call('POST', '/courses/delete', { ids: [ids[1], ids[2], 'csdl'] });
  check('Xoá nhiều môn cùng lúc (gồm môn có sẵn)', many.status === 200 && many.json.deleted === 3 && many.json.courses.length === 0, JSON.stringify(many.json).slice(0, 120));
  check('Môn có sẵn csdl vẫn tồn tại cho người khác', psql(`SELECT COUNT(*) FROM course WHERE id = 'csdl'`) === '1');
  check('Mục tiêu và đăng ký môn CSDL của A đã xoá', psql(`SELECT (SELECT COUNT(*) FROM goal WHERE user_id='${ua}') + (SELECT COUNT(*) FROM course_enrollment WHERE user_id='${ua}')`) === '0');
  check('Tài liệu có sẵn của csdl không bị xoá', Number(psql(`SELECT COUNT(*) FROM document WHERE owner_id IS NULL AND course_id = 'csdl'`)) === sharedBefore);
  check('B không bị ảnh hưởng', Array.isArray((await b.call('GET', '/courses')).json));
} finally {
  for (const e of EMAILS) psql(`DELETE FROM app_user WHERE email = '${e}'`);
  check('Đã dọn tài khoản thử', psql(`SELECT COUNT(*) FROM app_user WHERE email IN ('${EMAILS.join("','")}')`) === '0');
}
console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
process.exit(fail ? 1 : 0);
