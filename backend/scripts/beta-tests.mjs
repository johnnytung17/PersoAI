// Invite-only beta: who may register (form and Google), the public gate once the app is published, per-visitor limits and
// the invite script. Starts its own backends (ports 4140–4141) and a fake Google token endpoint; nothing leaves this computer.
// Run: npm run build, then node scripts/beta-tests.mjs   (PostgreSQL in Docker; DATABASE_URL + DB_CONTAINER for a test database)
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const DB = process.env.DB || 'persoai';
const STAMP = Date.now();
const HOST = 'beta.example.test';
const PASSWORD = `beta-pw-${STAMP}`;
const mail = (who) => `beta-${who}-${STAMP}@example.test`;

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
};
const psql = (sql) => execFileSync('docker', ['exec', CONTAINER, 'psql', '-U', 'persoai', '-d', DB, '-qAt', '-c', sql], { encoding: 'utf8' }).trim();
const invite = (...args) =>
  execFileSync(process.execPath, ['scripts/beta-invite.mjs', ...args], { cwd: BACKEND, encoding: 'utf8', env: { ...process.env, DB_CONTAINER: CONTAINER, DB, MAIL_USER: '', MAIL_PASS: '' } });
const tokenFor = (email) => /\?moi=([\w-]+)/.exec(invite('add', email, '--url', `https://${HOST}`))[1];

/* ---- Fake Google token endpoint: the code is the email ---- */
const nonces = new Map();
const google = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const email = new URLSearchParams(body).get('code');
    const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const claims = { iss: 'https://accounts.google.com', aud: 'test-client', exp: Math.floor(Date.now() / 1000) + 600, nonce: nonces.get(email), sub: `sub-${email}`, email, email_verified: true, hd: 'example.test', name: 'Beta' };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id_token: `${part({})}.${part(claims)}.sig` }));
  });
});
await new Promise((r) => google.listen(0, '127.0.0.1', r));

const children = [];
async function backend(port, extra) {
  const env = {
    ...process.env, PORT: String(port), PY_URL: 'http://127.0.0.1:1', REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '',
    GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_REDIRECT_URI: '',
    GOOGLE_TOKEN_URL: `http://127.0.0.1:${google.address().port}/token`, APP_URL: `https://${HOST}`,
    BETA_INVITE: 'on', BETA_SURVEY_URL: 'https://forms.gle/example', PUBLIC_URL: `https://${HOST}`, ...extra,
  };
  const child = spawn(process.execPath, ['dist/main.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  children.push(child);
  for (const end = Date.now() + 60_000; ; await new Promise((r) => setTimeout(r, 100))) {
    if (child.exitCode !== null || Date.now() > end) throw new Error(`backend ${port} did not start:\n${log}`);
    if (await fetch(`http://localhost:${port}/api/health`).then((r) => r.ok, () => false)) return port;
  }
}

/** node:http, because fetch does not let the Host header be set. */
function call(port, method, path, { body, cookie, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = request(
      { host: '127.0.0.1', port, method, path: `/api${path}`, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers } },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode, json, location: res.headers.location, cookies: (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]) });
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

const account = (email, token) => ({ email, password: PASSWORD, displayName: 'Beta', consent: true, invite: token });

async function viaGoogle(port, email) {
  const start = await call(port, 'GET', '/auth/google/start?intent=login&lang=vi');
  const url = new URL(start.location);
  nonces.set(email, url.searchParams.get('nonce'));
  const back = await call(port, 'GET', `/auth/google/callback?code=${encodeURIComponent(email)}&state=${url.searchParams.get('state')}`, { cookie: start.cookies.join('; ') });
  return { location: back.location, cookie: back.cookies.find((c) => c.startsWith('persoai_pending=') && !c.endsWith('=')) };
}

try {
  const port = await backend(4140);

  console.log('## Lời mời');
  const a = mail('a');
  const token = tokenFor(a);
  check('Script in link, CSDL chỉ giữ bản băm', !!token && psql(`SELECT count(*) FROM beta_invite WHERE email = '${a}' AND token_hash <> '${token}'`) === '1');
  let r = await call(port, 'GET', `/auth/beta?invite=${token}`);
  check('Link đúng → trả email được mời và link khảo sát', r.json?.inviteOnly === true && r.json.email === a && r.json.surveyUrl === 'https://forms.gle/example', JSON.stringify(r.json));
  r = await call(port, 'GET', '/auth/beta?invite=abcdefghijklmnopqrstuvwxyz');
  check('Link sai → không trả email', r.json?.email === null);
  r = await call(port, 'POST', '/auth/register', { body: account(a) });
  check('Đăng ký không có link → 403', r.status === 403, `status ${r.status}`);
  r = await call(port, 'POST', '/auth/register', { body: account(mail('other'), token) });
  check('Link của người khác → 403', r.status === 403, `status ${r.status}`);
  r = await call(port, 'POST', '/auth/register', { body: account(a, token) });
  check('Đúng email, đúng link → 201 và có phiên', r.status === 201 && r.cookies.some((c) => c.startsWith('persoai_session=')), `status ${r.status}`);
  const session = r.cookies.join('; ');
  r = await call(port, 'GET', `/auth/beta?invite=${token}`);
  check('Link chỉ dùng được một lần', r.json?.email === null);
  r = await call(port, 'POST', '/auth/login', { body: { email: a, password: PASSWORD } });
  check('Đã có tài khoản thì đăng nhập bình thường, không cần link', r.status === 200, `status ${r.status}`);
  const again = invite('add', a, '--url', `https://${HOST}`);
  check('Mời lại người đã có tài khoản → script báo, không tạo link', again.includes('already has an account') && !again.includes('?moi='), again);
  r = await call(port, 'POST', '/account/delete', { cookie: session, body: { password: PASSWORD } });
  check('Xoá tài khoản xoá luôn email trong danh sách mời', r.status === 200 && psql(`SELECT count(*) FROM beta_invite WHERE email = '${a}'`) === '0', `status ${r.status}`);

  const old = mail('old');
  const oldToken = tokenFor(old);
  psql(`UPDATE beta_invite SET expires_at = now() - interval '1 minute' WHERE email = '${old}'`);
  r = await call(port, 'POST', '/auth/register', { body: account(old, oldToken) });
  check('Link hết hạn → 403', r.status === 403, `status ${r.status}`);
  const fresh = tokenFor(old);
  r = await call(port, 'POST', '/auth/register', { body: account(old, oldToken) });
  check('Cấp link mới thì link cũ vẫn bị từ chối', r.status === 403);
  r = await call(port, 'POST', '/auth/register', { body: account(old, fresh) });
  check('Link mới dùng được', r.status === 201, `status ${r.status}`);

  console.log('## Google');
  const stranger = await viaGoogle(port, mail('stranger'));
  check('Google chưa được mời → quay về trang đăng nhập với not_invited', stranger.location === `https://${HOST}/dang-nhap?google=not_invited` && !stranger.cookie, stranger.location);
  const g = mail('google');
  tokenFor(g);
  const invited = await viaGoogle(port, g);
  check('Google đã được mời → sang bước hoàn tất', invited.location === `https://${HOST}/dang-ky/google` && !!invited.cookie, invited.location);
  r = await call(port, 'POST', '/auth/google/complete', { cookie: invited.cookie, body: { consent: true } });
  check('Hoàn tất → có tài khoản, lời mời được dùng', r.status === 201 && psql(`SELECT used_at IS NOT NULL FROM beta_invite WHERE email = '${g}'`) === 't', `status ${r.status}`);
  const removed = mail('removed');
  tokenFor(removed);
  const pending = await viaGoogle(port, removed);
  invite('remove', removed);
  r = await call(port, 'POST', '/auth/google/complete', { cookie: pending.cookie, body: { consent: true } });
  check('Gỡ lời mời giữa chừng → 403', r.status === 403, `status ${r.status}`);

  console.log('## Email mời');
  const inbox = [];
  const smtp = createTcpServer((s) => {
    let buf = '';
    let data = false;
    s.write('220 test\r\n');
    s.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf(data ? '\r\n.\r\n' : '\r\n')) >= 0; ) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + (data ? 5 : 2));
        if (data) {
          inbox.push(line);
          data = false;
          s.write('250 ok\r\n');
        } else if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) s.write('235 ok\r\n');
        else if (/^DATA/i.test(line)) {
          data = true;
          s.write('354 go\r\n');
        } else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  // Asynchronous: the fake server lives in this process and has to keep answering.
  const send = (args, extra = {}) =>
    promisify(execFile)(process.execPath, ['scripts/beta-invite.mjs', 'add', ...args, '--url', `https://${HOST}`], {
      cwd: BACKEND,
      env: { ...process.env, DB_CONTAINER: CONTAINER, DB, MAIL_HOST: '127.0.0.1', MAIL_PORT: String(smtp.address().port), MAIL_USER: 'moi@persoai.vn', MAIL_PASS: 'x', ...extra },
    }).then((o) => o.stdout);
  const friend = `beta-mail-${STAMP}@mail-test.vn`;
  let out = await send([friend]);
  const got = inbox[0]?.replace(/=\r\n/g, '').replace(/=3D/g, '=') ?? '';
  const sentToken = /\?moi=([\w-]+)/.exec(out)?.[1];
  check('Mời → gửi một email tới đúng người, trong thư có đúng link vừa in', out.includes('emailed') && inbox.length === 1 && got.includes(`To: ${friend}`) && !!sentToken && got.includes(sentToken), out);
  out = await send([`beta-no-${STAMP}@mail-test.vn`, '--no-mail']);
  check('--no-mail → không gửi, vẫn in link', inbox.length === 1 && out.includes('NOT emailed') && out.includes('?moi='), out);
  out = await send([mail('sample')]);
  check('Địa chỉ mẫu → không gửi', inbox.length === 1 && out.includes('sample address'), out);
  out = await send([`beta-down-${STAMP}@mail-test.vn`], { MAIL_PORT: '1' }).catch((e) => e.stdout);
  check('Máy chủ thư lỗi → báo chưa gửi, link vẫn in ra', out.includes('NOT emailed') && out.includes('?moi='), out);
  smtp.close();
  psql(`DELETE FROM beta_invite WHERE email LIKE 'beta-%-${STAMP}@mail-test.vn'`);

  console.log('## Cổng chặn khi đã công khai');
  const forwarded = (host) => ({ 'x-forwarded-for': '203.0.113.5', 'x-forwarded-host': host });
  r = await call(port, 'GET', '/auth/me', { headers: forwarded(HOST) });
  check('Đúng địa chỉ beta → vào được API (401 vì chưa đăng nhập)', r.status === 401, `status ${r.status}`);
  r = await call(port, 'GET', '/health', { headers: forwarded('evil.example.test') });
  check('Địa chỉ khác → 404', r.status === 404, `status ${r.status}`);
  const closed = await backend(4141, { PUBLIC_URL: '' });
  r = await call(closed, 'GET', '/health', { headers: forwarded(HOST) });
  check('Không đặt PUBLIC_URL → yêu cầu từ ngoài vẫn 404', r.status === 404, `status ${r.status}`);

  console.log('## Giới hạn theo người dùng');
  const guess = (xff) => call(port, 'POST', '/auth/login', { body: { email: mail('guess'), password: 'sai-mat-khau' }, headers: { 'x-forwarded-for': xff, 'x-forwarded-host': HOST } });
  for (let i = 0; i < 8; i++) await guess('198.51.100.1');
  check('Lần thứ 9 từ một địa chỉ → 429', (await guess('198.51.100.1')).status === 429);
  check('Bịa thêm địa chỉ phía trước không né được', (await guess('1.2.3.4, 198.51.100.1')).status === 429);
  check('Người ở địa chỉ khác không bị vạ lây', (await guess('198.51.100.2')).status === 401);
  const owner = mail('owner');
  await call(port, 'POST', '/auth/register', { body: account(owner, tokenFor(owner)) });
  const login = (xff, password) => call(port, 'POST', '/auth/login', { body: { email: owner, password }, headers: { 'x-forwarded-for': xff, 'x-forwarded-host': HOST } });
  await login('198.51.100.50', PASSWORD); // the owner's usual address
  const wrong = [];
  for (let i = 0; i < 6; i++) wrong.push(...(await Promise.all(Array.from({ length: 8 }, () => login(`203.0.113.${i}`, 'sai-mat-khau')))));
  check('Đoán một tài khoản từ nhiều địa chỉ: tổng cộng chỉ được 30 lần', wrong.filter((x) => x.status === 401).length === 30, `${wrong.filter((x) => x.status === 401).length}`);
  check('Chủ tài khoản ở địa chỉ quen vẫn đăng nhập được', (await login('198.51.100.50', PASSWORD)).status === 200);
  check('Địa chỉ mới phải chờ, kể cả khi đúng mật khẩu', (await login('198.51.100.51', PASSWORD)).status === 429);
} catch (e) {
  fail++;
  console.log(`FAIL  ${e.stack}`);
} finally {
  psql(`DELETE FROM beta_invite WHERE email LIKE 'beta-%-${STAMP}@example.test'; DELETE FROM app_user WHERE email LIKE 'beta-%-${STAMP}@example.test'`);
  for (const child of children) child.kill();
  google.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exitCode = fail ? 1 : 0;
}
