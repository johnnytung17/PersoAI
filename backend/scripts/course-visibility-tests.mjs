// When is the built-in course csdl (with its built-in documents) shown to a student?
// Part 1: matchBuiltInCourse (pure, from dist/). Part 2: against a running backend, with 2 temporary accounts:
//   a business student never sees csdl; a student who names it (survey or "Thêm môn") gets the built-in course, not a copy.
// Run: npm run build && node scripts/course-visibility-tests.mjs
//   (part 2 needs the backend, API default http://localhost:4000, and PostgreSQL in Docker `persoai-postgres` for clean-up)
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { matchBuiltInCourse } = require('../dist/data/course-match.js');
const { generateCourseCode } = require('../dist/data/course-code.js');
const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const EMAILS = [`course-test-biz-${STAMP}@example.test`, `course-test-it-${STAMP}@example.test`];

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

console.log('## Mã môn do hệ thống sinh');
check('tự sinh từ chữ cái đầu', generateCourseCode('Marketing căn bản', []) === 'MCB101');
check('trùng mã thì tăng số', generateCourseCode('Hóa đại cương', ['HDC101']) === 'HDC102');
check('tên một từ lấy 2 chữ', generateCourseCode('Toán', []) === 'TO101');
check('tên dài cắt còn 4 chữ', generateCourseCode('Nguyên lý hệ điều hành máy tính', []) === 'NLHD101');
check('tên không có chữ cái → MON', generateCourseCode('123', []) === 'MON101');

console.log('## Tên môn nào khớp môn có sẵn CSDL');
const BUILT_IN = [{ id: 'csdl', code: 'CSDL', name: 'Cơ sở dữ liệu' }];
for (const n of ['Cơ sở dữ liệu', 'cơ sở  dữ liệu', 'CƠ SỞ DỮ LIỆU', 'Môn Cơ sở dữ liệu', 'CSDL', 'Database', 'Database Systems', 'Hệ cơ sở dữ liệu', 'Co so du lieu']) {
  check(`"${n}" → csdl`, matchBuiltInCourse(n, BUILT_IN)?.id === 'csdl');
}
for (const n of ['Marketing căn bản', 'Quản trị kinh doanh', 'Phân tích dữ liệu', 'Cơ sở dữ liệu nâng cao', 'Khoa học dữ liệu', 'Dữ liệu lớn', 'Kinh tế vi mô', '']) {
  check(`"${n}" → môn riêng`, matchBuiltInCourse(n, BUILT_IN) === undefined);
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
const hasCsdl = (courses) => Array.isArray(courses) && courses.some((c) => c.id === 'csdl');

console.log('\n## Qua API (tài khoản tạm)');
try {
  const biz = client();
  const it = client();
  await biz.call('POST', '/auth/register', { email: EMAILS[0], password: 'matkhau-thu-123', displayName: 'QTKD', consent: true });
  await it.call('POST', '/auth/register', { email: EMAILS[1], password: 'matkhau-thu-123', displayName: 'CNTT', consent: true });

  check('Tài khoản mới: không thấy môn CSDL', !hasCsdl((await biz.call('GET', '/courses')).json));
  // What SurveyView sends for the courses extracted from the narrative.
  const mkt = await biz.call('POST', '/courses', { name: 'Marketing căn bản' });
  check('SV quản trị kinh doanh thêm "Marketing căn bản" → môn riêng', mkt.status === 201 && mkt.json?.id !== 'csdl' && !mkt.json?.builtIn);
  check('SV quản trị kinh doanh vẫn không thấy môn CSDL', !hasCsdl((await biz.call('GET', '/courses')).json));

  const join = await it.call('POST', '/courses', { name: 'Cơ sở dữ liệu' });
  const csdl = join.json?.courses?.find((c) => c.id === 'csdl');
  check('SV CNTT thêm "Cơ sở dữ liệu" → vào môn có sẵn csdl, không tạo bản sao', join.status === 201 && join.json?.id === 'csdl' && join.json?.builtIn === true);
  check('Môn CSDL hiện kèm tài liệu có sẵn', csdl?.documents > 0, `${csdl?.documents} tài liệu`);
  const again = await it.call('POST', '/courses', { name: 'CSDL' });
  const courses = again.json?.courses ?? [];
  check('Thêm lần nữa bằng tên khác ("CSDL") → không trùng môn', again.json?.id === 'csdl' && courses.filter((c) => /c(ơ|o) s(ở|o) d(ữ|u) li(ệ|e)u/i.test(c.name)).length === 1);
  check('SV quản trị kinh doanh vẫn không thấy môn CSDL sau khi người khác thêm', !hasCsdl((await biz.call('GET', '/courses')).json));
} finally {
  for (const e of EMAILS) psql(`DELETE FROM app_user WHERE email = '${e}'`); // enrollments and own courses go with the account (ON DELETE CASCADE)
  check('Đã dọn tài khoản thử', psql(`SELECT COUNT(*) FROM app_user WHERE email IN ('${EMAILS.join("','")}')`) === '0');
}

console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
process.exit(fail ? 1 : 0);
