// "Continue with Google": the OAuth checks, which account a Google sign-in may open, and deleting an account that has no
// password. Nothing leaves this computer: the script starts its own backends (ports 4113–4114) with a fake token endpoint.
// Run: npm run build (in backend/), then node backend/scripts/google-auth-tests.mjs   (needs PostgreSQL in Docker `persoai-postgres`)
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const STAMP = Date.now();
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const APP = 'http://web.test.local';
const PASSWORD = `old-pw-${STAMP}`;
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
};
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-U', 'persoai', '-d', 'persoai', '-qAt', '-c', sql], { encoding: 'utf8' }).trim();

/* ---- Fake Google token endpoint: a code stands for the claims registered under it ---- */
const codes = new Map();
const google = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const p = new URLSearchParams(body);
    const c = codes.get(p.get('code'));
    codes.delete(p.get('code'));
    const pkce = c && createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url') === c.challenge;
    if (!c || !pkce || p.get('client_secret') !== 'test-secret' || p.get('grant_type') !== 'authorization_code') {
      res.writeHead(400).end('{"error":"invalid_grant"}');
      return;
    }
    const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id_token: `${part({ alg: 'RS256' })}.${part(c.claims)}.sig` }));
  });
});

/* ---- Backends: every GOOGLE_* is set here, so backend/.env is never used ---- */
const children = [];
async function backend(port, extra = {}) {
  const env = {
    ...process.env, PORT: String(port), REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '', APP_URL: APP,
    GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_REDIRECT_URI: '',
    GOOGLE_TOKEN_URL: `http://127.0.0.1:${google.address().port}/token`, ...extra,
  };
  const child = spawn(process.execPath, ['dist/main.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  children.push(child);
  for (const end = Date.now() + 60_000; ; await new Promise((r) => setTimeout(r, 100))) {
    if (child.exitCode !== null || Date.now() > end) throw new Error(`backend ${port} did not start:\n${log}`);
    if (await fetch(`http://localhost:${port}/api/health`).then((r) => r.ok, () => false)) break;
  }
  return `http://localhost:${port}/api`;
}

/** A browser: keeps the cookies it is given and does not follow redirects. */
function browser(api) {
  const jar = new Map();
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${api}/${path}`, {
      method,
      redirect: 'manual',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
      body: body && JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [k, v] = line.split(';')[0].split('=');
      v ? jar.set(k, v) : jar.delete(k);
    }
    return { status: res.status, location: res.headers.get('location') ?? '', json: await res.json().catch(() => null) };
  };
  return { jar, call };
}

let n = 0;
const email = (tag, domain = 'gmail.com') => `google-test-${STAMP}-${tag}@${domain}`;
const person = (tag, extra = {}) => ({ sub: `sub-${STAMP}-${tag}`, email: email(tag), email_verified: true, name: `Thử ${tag}`, ...extra });

/** start → (Google) → callback. `claims` override what Google says; `query` overrides what comes back to the callback. */
async function signIn(b, who, { claims = {}, query = {}, intent = 'login' } = {}) {
  const start = await b.call('GET', `auth/google/start?intent=${intent}&lang=vi`);
  if (start.status !== 302) return { start, status: start.status, location: '' };
  const url = new URL(start.location);
  const code = `code-${++n}`;
  codes.set(code, {
    challenge: url.searchParams.get('code_challenge'),
    claims: { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, nonce: url.searchParams.get('nonce'), ...who, ...claims },
  });
  const back = { code, state: url.searchParams.get('state'), ...query };
  for (const k of Object.keys(back)) if (back[k] === null) delete back[k];
  const res = await b.call('GET', `auth/google/callback?${new URLSearchParams(back)}`);
  return { ...res, start, authUrl: url };
}

const rows = (e) => Number(psql(`SELECT count(*) FROM app_user WHERE email = '${e}'`));
const register = async (api, tag, extra = {}) => {
  const b = browser(api);
  const r = await b.call('POST', 'auth/register', { email: email(tag, extra.domain), password: PASSWORD, displayName: `Có sẵn ${tag}`, consent: true });
  if (r.status !== 201) throw new Error(`register: ${r.status} ${JSON.stringify(r.json)}`);
  return { id: r.json.user.id, email: r.json.user.email, b };
};
const complete = (b, extra = {}) => b.call('POST', 'auth/google/complete', { displayName: 'Người Mới', role: 'student', consent: true, lang: 'vi', ...extra });
const loggedIn = async (b) => (await b.call('GET', 'auth/me')).json?.user;

try {
  await new Promise((r) => google.listen(0, '127.0.0.1', r));
  const api = await backend(4113);
  const off = await backend(4114, { GOOGLE_CLIENT_ID: '' });

  // ---- Configuration
  check('Có Client ID: báo dùng được Google; không có: báo tắt và start trả 404', (await browser(api).call('GET', 'auth/providers')).json.google === true && (await browser(off).call('GET', 'auth/providers')).json.google === false && (await browser(off).call('GET', 'auth/google/start')).status === 404);
  const first = await signIn(browser(api), person('new'));
  const q = first.authUrl.searchParams;
  check('Chuyển sang Google đúng địa chỉ, chỉ xin openid email profile, có state, nonce, PKCE S256', first.authUrl.origin === 'https://accounts.google.com' && q.get('scope') === 'openid email profile' && q.get('state') && q.get('nonce') && q.get('code_challenge_method') === 'S256' && q.get('prompt') === 'select_account' && q.get('redirect_uri') === 'http://localhost:4113/api/auth/google/callback');

  // ---- Checks on the way back: none of these may create a session or a pending sign-in
  const refused = async (name, options, code = 'failed') => {
    const b = browser(api);
    const r = await signIn(b, person('bad'), options);
    check(name, r.location === `${APP}/dang-nhap?google=${code}` && !b.jar.has('persoai_session') && !b.jar.has('persoai_pending') && rows(email('bad')) === 0, r.location);
  };
  await refused('state sai bị từ chối', { query: { state: 'khac' } });
  await refused('nonce sai bị từ chối', { claims: { nonce: 'khac' } });
  await refused('aud của ứng dụng khác bị từ chối', { claims: { aud: 'other-app' } });
  await refused('iss không phải Google bị từ chối', { claims: { iss: 'https://evil.example' } });
  await refused('Token hết hạn bị từ chối', { claims: { exp: Math.floor(Date.now() / 1000) - 5 } });
  await refused('Mã Google không đổi được bị từ chối', { query: { code: 'khong-co' } });
  await refused('Người dùng bấm huỷ ở Google', { query: { code: null, error: 'access_denied' } }, 'cancelled');
  await refused('email_verified = false bị từ chối', { claims: { email_verified: false } }, 'unverified');
  const noCookie = await browser(api).call('GET', 'auth/google/callback?code=x&state=y');
  check('Callback không có cookie của trình duyệt này bị từ chối', noCookie.location === `${APP}/dang-nhap?google=failed`, noCookie.location);

  // ---- New account
  const nb = browser(api);
  const go = await signIn(nb, person('new'));
  check('Người mới: sang trang hoàn tất, chưa tạo tài khoản, chưa có phiên', go.location === `${APP}/dang-ky/google` && rows(email('new')) === 0 && !nb.jar.has('persoai_session'), go.location);
  const shown = await nb.call('GET', 'auth/google/pending');
  check('Trang hoàn tất đọc được email và tên', shown.json?.kind === 'new' && shown.json.email === email('new') && shown.json.name === 'Thử new', JSON.stringify(shown.json));
  check('Cookie chờ không dùng được làm cookie phiên', (await browser(api).call('GET', 'auth/me', undefined, { Cookie: `persoai_session=${nb.jar.get('persoai_pending')}` })).status === 401);
  check('Chưa đồng ý điều khoản thì không tạo tài khoản', (await complete(nb, { consent: false })).status === 400 && rows(email('new')) === 0);
  check('Tên chứa liên kết bị từ chối', (await complete(nb, { displayName: 'xem abc.com' })).status === 400);
  check('Không gọi được bước liên kết bằng phiên chờ của người mới', (await nb.call('POST', 'auth/google/link', { password: PASSWORD })).status === 400);
  const made = await complete(nb);
  check('Đồng ý thì tạo tài khoản không mật khẩu và đăng nhập luôn', made.status === 201 && made.json.user.hasPassword === false && (await loggedIn(nb))?.email === email('new') && psql(`SELECT password_hash IS NULL AND email_verified_at IS NOT NULL AND consent_at IS NOT NULL AND NOT email_reminders FROM app_user WHERE email = '${email('new')}'`) === 't', `${made.status}`);
  const again = browser(api);
  const back = await signIn(again, person('new'), { claims: { email: email('doi-email') } });
  check('Lần sau vào đúng tài khoản theo sub, kể cả khi email Google đã đổi', back.location === `${APP}/khao-sat` && (await loggedIn(again))?.email === email('new'), back.location);
  const pw = await browser(api).call('POST', 'auth/login', { email: email('new'), password: 'demo1234' });
  check('Tài khoản không mật khẩu không đăng nhập được bằng mật khẩu', pw.status === 401, `${pw.status}`);

  // ---- Existing account: pre-registration by a stranger must not be merged silently
  const victim = await register(api, 'pre');
  const vb = browser(api);
  const pre = await signIn(vb, person('pre'));
  check('Email trùng tài khoản chưa xác minh: đòi mật khẩu, không tự gộp', pre.location === `${APP}/dang-nhap/lien-ket` && !vb.jar.has('persoai_session') && psql(`SELECT google_sub IS NULL FROM app_user WHERE id = '${victim.id}'`) === 't', pre.location);
  check('Mật khẩu sai không liên kết', (await vb.call('POST', 'auth/google/link', { password: 'sai-mat-khau' })).status === 400 && psql(`SELECT google_sub IS NULL FROM app_user WHERE id = '${victim.id}'`) === 't');
  const linked = await vb.call('POST', 'auth/google/link', { password: PASSWORD });
  check('Đúng mật khẩu thì liên kết, giữ mật khẩu cũ', linked.status === 200 && (await loggedIn(vb))?.id === victim.id && linked.json.user.hasPassword === true && (await browser(api).call('POST', 'auth/login', { email: victim.email, password: PASSWORD })).status === 200, `${linked.status}`);

  const verified = await register(api, 'ok');
  psql(`UPDATE app_user SET email_verified_at = now() WHERE id = '${verified.id}'`);
  const okb = browser(api);
  const auto = await signIn(okb, person('ok'));
  check('Email đã xác minh + Gmail: tự liên kết và đăng nhập', (await loggedIn(okb))?.id === verified.id, auto.location);
  const other = await signIn(browser(api), person('ok', { sub: `sub-${STAMP}-ke-khac` }));
  check('Tài khoản đã liên kết một Google khác thì từ chối', other.location === `${APP}/dang-nhap?google=other_google`, other.location);

  const work = await register(api, 'ws', { domain: 'truong.test' });
  psql(`UPDATE app_user SET email_verified_at = now() WHERE id = '${work.id}'`);
  const notSure = await signIn(browser(api), person('ws', { email: work.email }));
  check('Email ngoài Gmail không có hd: Google không đảm bảo, vẫn đòi mật khẩu', notSure.location === `${APP}/dang-nhap/lien-ket`, notSure.location);
  const wsb = browser(api);
  const sure = await signIn(wsb, person('ws', { email: work.email, hd: 'truong.test' }));
  check('Email Google Workspace (có hd) đã xác minh: tự liên kết', (await loggedIn(wsb))?.id === work.id, sure.location);

  const mentorB = browser(api);
  await signIn(mentorB, person('mentor'));
  const mentor = await complete(mentorB, { role: 'mentor' });
  const mentorAgain = await signIn(browser(api), person('mentor'));
  check('Tạo được tài khoản mentor, lần sau vào thẳng trang mentor', mentor.json?.user?.role === 'mentor' && mentorAgain.location === `${APP}/mentor`, mentorAgain.location);

  // ---- Deleting an account that has no password
  const noProof = await nb.call('POST', 'account/delete', {});
  const guess = await nb.call('POST', 'account/delete', { password: 'demo1234' });
  check('Xoá tài khoản Google khi chưa xác nhận bị từ chối', noProof.status === 400 && guess.status === 400 && rows(email('new')) === 1, `${noProof.status} ${guess.status}`);
  check('Bắt đầu xác nhận xoá cần phiên đăng nhập', (await browser(api).call('GET', 'auth/google/start?intent=delete')).status === 401);
  const wrong = await signIn(nb, person('nguoi-khac'), { intent: 'delete' });
  check('Xác nhận bằng tài khoản Google khác bị từ chối', wrong.location === `${APP}/quyen-rieng-tu?google=wrong` && !nb.jar.has('persoai_confirm'), wrong.location);
  const right = await signIn(nb, person('new'), { intent: 'delete' });
  check('Xác nhận đúng tài khoản thì nhận cookie xác nhận', right.location === `${APP}/quyen-rieng-tu?google=confirmed` && nb.jar.has('persoai_confirm'), right.location);
  const stolen = await mentorB.call('POST', 'account/delete', {}, { Cookie: `persoai_session=${mentorB.jar.get('persoai_session')}; persoai_confirm=${nb.jar.get('persoai_confirm')}` });
  check('Cookie xác nhận của người này không xoá được tài khoản người khác', stolen.status === 400 && rows(email('mentor')) === 1, `${stolen.status}`);
  const exported = await nb.call('GET', 'account/export');
  check('File tải dữ liệu có mã định danh Google', exported.json?.account?.google_id === `sub-${STAMP}-new`);
  const gone = await nb.call('POST', 'account/delete', {});
  check('Đã xác nhận thì xoá được', gone.status === 200 && rows(email('new')) === 0, `${gone.status} ${JSON.stringify(gone.json)}`);
  const both = await signIn(vb, person('pre'), { intent: 'delete' });
  const skip = await vb.call('POST', 'account/delete', {});
  check('Tài khoản có mật khẩu vẫn phải nhập mật khẩu, xác nhận Google không thay được', both.location.endsWith('google=confirmed') && skip.status === 400 && rows(victim.email) === 1, `${skip.status}`);

  // ---- Through the tunnel
  const tunnel = await browser(api).call('GET', 'auth/google/start', undefined, { 'x-forwarded-for': '1.2.3.4' });
  check('Qua đường hầm Cloudflare, đăng nhập Google trả 404', tunnel.status === 404, `${tunnel.status}`);
} catch (err) {
  fail++;
  console.error('LỖI:', err);
} finally {
  for (const c of children) c.kill();
  google.close();
  psql(`DELETE FROM app_user WHERE email LIKE 'google-test-${STAMP}-%'`);
}
console.log(`\n${pass}/${pass + fail} đạt`);
process.exit(fail ? 1 : 0);
