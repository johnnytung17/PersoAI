// Avatar tests (PUT /api/auth/avatar) against a running backend. Creates two throwaway accounts and deletes only those.
// Run: node backend/scripts/avatar-tests.mjs   (needs backend :4000 and PostgreSQL in Docker `persoai-postgres`)
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const emails = ['a', 'b'].map((x) => `avatar-test-${x}-${STAMP}@example.test`);
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
}

async function call(method, path, cookie, body) {
  const res = await fetch(`${API}/api/auth/${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
  return { status: res.status, json: await res.json().catch(() => null), cookie: set?.split(';')[0] };
}

const url = (type, bytes) => `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 0];
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');
const padded = (n) => Buffer.concat([Buffer.from(JPG), Buffer.alloc(n - JPG.length)]);

try {
  const [a, b] = await Promise.all(emails.map((email) => call('POST', 'register', '', { email, password: `pw-${STAMP}`, displayName: 'Avatar Test', consent: true })));
  check('Tài khoản mới có avatar = null', a.status === 201 && a.json?.user.avatar === null, JSON.stringify(a.json));

  const good = { 'màu nền': 'color:teal', 'biểu tượng': 'icon:cat:pink', PNG: url('png', PNG), JPG: url('jpeg', JPG), WebP: url('webp', WEBP), 'ảnh đúng 200 KB': url('jpeg', padded(200 * 1024)) };
  for (const [name, avatar] of Object.entries(good)) {
    const put = await call('PUT', 'avatar', a.cookie, { avatar });
    const me = await call('GET', 'me', a.cookie);
    check(`Nhận ${name} và /auth/me trả lại đúng`, put.status === 200 && put.json?.user.avatar === avatar && me.json?.user.avatar === avatar, `${put.status} ${put.json?.message}`);
  }

  const last = good['ảnh đúng 200 KB'];
  const bad = {
    'ảnh quá 200 KB': url('jpeg', padded(200 * 1024 + 1)),
    SVG: url('svg+xml', Buffer.from('<svg/>')),
    'HTML giả PNG': url('png', Buffer.from('<script>alert(1)</script>')),
    'đường dẫn ngoài': 'https://example.test/a.png',
    'base64 hỏng': 'data:image/png;base64,"><b>',
    'màu lạ': 'color:neon',
    'biểu tượng lạ': 'icon:dragon:blue',
    'thừa phần': 'icon:cat:blue:x',
    'huy hiệu chưa đạt': 'badge:1',
    'màu huy hiệu chưa đạt': 'color:b1',
    'biểu tượng màu huy hiệu chưa đạt': 'icon:flower:b2',
    'huy hiệu lạ': 'badge:7',
    'badge thừa phần': 'badge:latest:x',
    'chuỗi rỗng': '',
    số: 5,
    'thiếu trường': undefined,
  };
  for (const [name, avatar] of Object.entries(bad)) {
    const r = await call('PUT', 'avatar', a.cookie, { avatar });
    check(`Từ chối ${name} (400)`, r.status === 400, `${r.status}`);
  }
  check('Avatar cũ còn nguyên sau các lần bị từ chối', (await call('GET', 'me', a.cookie)).json?.user.avatar === last);

  const follow = await call('PUT', 'avatar', a.cookie, { avatar: 'badge:latest' });
  check('Chọn "huy hiệu mới nhất" được cả khi chưa có huy hiệu', follow.status === 200 && follow.json?.user.avatar === 'badge:latest', `${follow.status}`);
  const flower = await call('PUT', 'avatar', a.cookie, { avatar: 'icon:flower:pink' });
  check('Nhận biểu tượng cánh hoa', flower.status === 200, `${flower.status}`);
  // One study day earns the first badge only.
  execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', 'persoai', '-c', `INSERT INTO llm_call_log (user_id, purpose, app_day) VALUES ('${a.json.user.id}', 'teach_back', '2000-01-01')`]);
  for (const [avatar, want] of [['badge:1', 200], ['color:b1', 200], ['icon:flower:b1', 200], ['badge:2', 400], ['color:b2', 400]]) {
    const r = await call('PUT', 'avatar', a.cookie, { avatar });
    check(`Sau 1 ngày học: ${avatar} → ${want}`, r.status === want, `${r.status}`);
  }

  check('Chưa đăng nhập → 401', (await call('PUT', 'avatar', '', { avatar: null })).status === 401);
  await call('PUT', 'avatar', a.cookie, { avatar: 'color:red', id: b.json.user.id, userId: b.json.user.id });
  check('Không đổi được avatar của người khác', (await call('GET', 'me', b.cookie)).json?.user.avatar === null);
  const login = await call('POST', 'login', '', { email: emails[0], password: `pw-${STAMP}` });
  check('Đăng nhập lại vẫn còn avatar', login.json?.user.avatar === 'color:red');
  const reset = await call('PUT', 'avatar', a.cookie, { avatar: null });
  check('Về mặc định (null)', reset.status === 200 && reset.json?.user.avatar === null);
} catch (e) {
  check('Chạy hết kịch bản', false, String(e));
} finally {
  const list = emails.map((e) => `'${e}'`).join(',');
  const left = execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-U', 'persoai', '-d', 'persoai', '-At', '-c', `DELETE FROM app_user WHERE email IN (${list})`, '-c', `SELECT COUNT(*) FROM app_user WHERE email IN (${list})`], { encoding: 'utf8' });
  check('Đã dọn tài khoản thử', left.trim().split('\n').pop().trim() === '0', left);
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}
