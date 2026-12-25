// Forgotten-password tests: code by email, new password, brute-force and abuse limits. Nothing leaves this computer:
// the script starts its own backends (ports 4111–4112) against a fake SMTP server on 127.0.0.1.
// Run: npm run build (in backend/), then node backend/scripts/reset-tests.mjs   (needs PostgreSQL in Docker `persoai-postgres`)
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const STAMP = Date.now();
const TODAY = '2026-11-05';
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
};
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-U', 'persoai', '-d', 'persoai', '-qAt', '-c', sql], { encoding: 'utf8' }).trim();
async function until(fn, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const v = await fn();
    if (v) return v;
  }
  return null;
}

/* ---- Fake SMTP server ---- */
const inbox = [];
let reject = false;
const smtp = createServer((s) => {
  let buf = '';
  let data = false;
  let to = '';
  s.on('error', () => {});
  s.write('220 fake\r\n');
  s.on('data', (d) => {
    buf += d.toString('utf8');
    for (;;) {
      const end = data ? buf.indexOf('\r\n.\r\n') : buf.indexOf('\r\n');
      if (end < 0) return;
      const chunk = buf.slice(0, end);
      buf = buf.slice(end + (data ? 5 : 2));
      if (data) {
        data = false;
        inbox.push({ to, raw: chunk, ...parseMail(chunk) });
        s.write('250 ok\r\n');
      } else if (/^EHLO/i.test(chunk)) s.write('250-fake\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH/i.test(chunk)) s.write(reject ? '535 bad credentials\r\n' : '235 ok\r\n');
      else if (/^RCPT TO:<(.*)>/i.test(chunk)) (to = /<(.*)>/.exec(chunk)[1]), s.write('250 ok\r\n');
      else if (/^DATA/i.test(chunk)) (data = true), s.write('354 go\r\n');
      else if (/^QUIT/i.test(chunk)) s.end('221 bye\r\n');
      else s.write('250 ok\r\n');
    }
  });
});
function decodePart(head, body) {
  if (/content-transfer-encoding:\s*base64/i.test(head)) return Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8');
  if (!/content-transfer-encoding:\s*quoted-printable/i.test(head)) return body;
  return Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
}
/** text/plain and text/html parts of a message (a single part counts as text). */
function parseMail(raw) {
  const split = (x) => [x.slice(0, x.indexOf('\r\n\r\n')), x.slice(x.indexOf('\r\n\r\n') + 4)];
  const [head, body] = split(raw);
  const boundary = /boundary="?([^"\r\n;]+)"?/i.exec(head)?.[1];
  if (!boundary) return { text: decodePart(head, body), html: '' };
  const out = { text: '', html: '' };
  for (const part of body.split(`--${boundary}`)) {
    if (!part.trim() || part.trim() === '--') continue;
    const [h, b] = split(part.replace(/^\r\n/, ''));
    const content = decodePart(h, b.replace(/\r\n$/, ''));
    if (/content-type:\s*text\/html/i.test(h)) out.html = content;
    else out.text = content;
  }
  return out;
}

/* ---- Backends: every MAIL_* is set here, so backend/.env is never used ---- */
const children = [];
async function backend(port, extra) {
  const env = { ...process.env, PORT: String(port), DEMO_TODAY: TODAY, REMINDER_INTERVAL_MIN: '0', MAIL_HOST: '127.0.0.1', MAIL_PORT: String(smtp.address().port), MAIL_USER: 'sender@mail.local', MAIL_PASS: 'fake pass', MAIL_FROM_NAME: 'PersoAI', MAIL_HOURS: '0-24', APP_URL: '', MAIL_ACTION_URL: `http://localhost:${port}`, ...extra };
  const child = spawn(process.execPath, ['dist/main.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  children.push(child);
  const up = await until(async () => {
    if (child.exitCode !== null) throw new Error(`backend ${port} stopped:\n${log}`);
    return fetch(`http://localhost:${port}/api/health`).then((r) => r.ok, () => false);
  }, 60_000);
  if (!up) throw new Error(`backend ${port} did not start:\n${log}`);
  return async (method, path, cookie, body) => {
    const res = await fetch(`http://localhost:${port}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body && JSON.stringify(body) });
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
    return { status: res.status, json: await res.json().catch(() => null), cookie: set?.split(';')[0] };
  };
}
const emails = [];
const OLD = `old-pw-${STAMP}`;
const NEW = `new-pw-${STAMP}`;
async function user(call, tag) {
  const email = `reset-test-${STAMP}-${tag}@mail.local`;
  emails.push(email);
  const r = await call('POST', 'auth/register', '', { email, password: OLD, displayName: `Thử ${tag}`, consent: true });
  if (r.status !== 201) throw new Error(`register: ${r.status} ${JSON.stringify(r.json)}`);
  return { id: r.json.user.id, email };
}
const mailsTo = (u) => inbox.filter((m) => m.to === u.email);
const codeIn = (m) => /\b(\d{6})\b/.exec(m.text)?.[1];
/** Lets a new code be requested at once (the 60-second gap is tested on its own). */
const openGap = (u) => psql(`UPDATE password_reset SET sent_at = now() - interval '2 minutes' WHERE user_id = '${u.id}'`);
const login = (call, email, password) => call('POST', 'auth/login', '', { email, password });

try {
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  const call = await backend(4111, {}); // applies schema.sql, so the table exists
  const ghost = `nobody-${STAMP}@mail.local`;
  const a = await user(call, 'a');

  // ---- Asking for a code
  const unknown = await call('POST', 'auth/forgot', '', { email: ghost });
  const known = await call('POST', 'auth/forgot', '', { email: a.email });
  check('Email chưa đăng ký và email đã đăng ký trả lời giống hệt nhau (200 {ok:true})', unknown.status === 200 && known.status === 200 && JSON.stringify(unknown.json) === JSON.stringify(known.json) && known.json.ok === true, `${unknown.status} ${known.status}`);
  const first = await until(() => mailsTo(a)[0]);
  const code1 = first && codeIn(first);
  check('Email đã đăng ký nhận 1 thư có mã 6 số; email lạ không nhận gì', !!code1 && mailsTo(a).length === 1 && !inbox.some((m) => m.to === ghost), `${inbox.length} thư`);
  check('Thư không chứa mật khẩu; ghi chú hiệu lực 10 phút', !first?.text.includes(OLD) && /10 phút/.test(first?.text ?? ''));
  check('Trong CSDL chỉ lưu băm của mã, không lưu mã; hộp thư đi đã che mã', psql(`SELECT code_hash FROM password_reset WHERE user_id = '${a.id}'`) !== code1 && !psql(`SELECT body FROM email_outbox WHERE user_id = '${a.id}' AND subject LIKE '%đặt lại%'`).includes(code1));
  check('Email sai định dạng → 400', (await call('POST', 'auth/forgot', '', { email: 'khong-phai-email' })).status === 400 && (await call('POST', 'auth/forgot', '', {})).status === 400);
  await call('POST', 'auth/forgot', '', { email: a.email });
  await new Promise((r) => setTimeout(r, 1200));
  check('Yêu cầu lại trong vòng 60 giây không gửi thêm thư (mã cũ vẫn dùng được)', mailsTo(a).length === 1);

  // ---- Using the code
  const bad = await call('POST', 'auth/reset', '', { email: a.email, code: code1 === '000000' ? '111111' : '000000', password: NEW });
  check('Mã sai → 400, mật khẩu cũ vẫn đăng nhập được', bad.status === 400 && (await login(call, a.email, OLD)).status === 200, `${bad.status}`);
  const ghostReset = await call('POST', 'auth/reset', '', { email: ghost, code: '123456', password: NEW });
  check('Email lạ + mã bất kỳ → cùng thông báo lỗi như mã sai (không lộ email nào có tài khoản)', ghostReset.status === 400 && ghostReset.json.message === bad.json.message, ghostReset.json?.message);
  const short = await call('POST', 'auth/reset', '', { email: a.email, code: code1, password: 'ngan' });
  const long = await call('POST', 'auth/reset', '', { email: a.email, code: code1, password: 'x'.repeat(80) });
  check('Mật khẩu mới < 8 hoặc > 72 byte → 400 và không tốn mã', short.status === 400 && long.status === 400 && psql(`SELECT tries FROM password_reset WHERE user_id = '${a.id}'`) === '1');
  check('Mã không phải 6 chữ số → 400', (await call('POST', 'auth/reset', '', { email: a.email, code: '12ab56', password: NEW })).status === 400);
  const unverifiedBefore = psql(`SELECT email_verified_at IS NULL FROM app_user WHERE id = '${a.id}'`) === 't';
  const earlier = (await login(call, a.email, OLD)).cookie;
  const earlierOk = (await call('GET', 'auth/me', earlier)).status === 200;
  const ok = await call('POST', 'auth/reset', '', { email: a.email, code: code1, password: NEW });
  check('Mã đúng + mật khẩu hợp lệ → 200, không tạo phiên đăng nhập', ok.status === 200 && ok.json.ok === true && !ok.cookie, `${ok.status}`);
  check('Sau đổi: mật khẩu cũ bị từ chối, mật khẩu mới đăng nhập được', (await login(call, a.email, OLD)).status === 401 && (await login(call, a.email, NEW)).status === 200);
  check('Mật khẩu trong CSDL là băm bcrypt, không phải bản gốc', /^\$2[aby]\$12\$/.test(psql(`SELECT password_hash FROM app_user WHERE id = '${a.id}'`)));
  check('Phiên mở trước khi đổi mật khẩu không còn dùng được', earlierOk && (await call('GET', 'auth/me', earlier)).status === 401);
  check('Nhận được mã tức là chứng minh email: tài khoản chưa xác minh trở thành đã xác minh', unverifiedBefore && psql(`SELECT email_verified_at IS NOT NULL FROM app_user WHERE id = '${a.id}'`) === 't');
  check('Cùng một mã không dùng lại được lần hai', (await call('POST', 'auth/reset', '', { email: a.email, code: code1, password: `${NEW}-2` })).status === 400 && (await login(call, a.email, NEW)).status === 200);
  check('Đổi mật khẩu không bật nhắc nhở email', psql(`SELECT email_reminders FROM app_user WHERE id = '${a.id}'`) === 'f');

  // ---- Guessing and expiry
  const b = await user(call, 'b');
  await call('POST', 'auth/forgot', '', { email: b.email });
  const codeB = codeIn(await until(() => mailsTo(b)[0]));
  const wrong = codeB === '000000' ? '111111' : '000000';
  const tries = [];
  for (let i = 0; i < 5; i++) tries.push((await call('POST', 'auth/reset', '', { email: b.email, code: wrong, password: NEW })).status);
  const afterLock = await call('POST', 'auth/reset', '', { email: b.email, code: codeB, password: NEW });
  check('Sai 5 lần thì mã bị khoá: mã đúng ở lần thứ 6 cũng bị từ chối', tries.every((s) => s === 400) && afterLock.status === 400 && (await login(call, b.email, OLD)).status === 200, `${tries} ${afterLock.status}`);
  openGap(b);
  await call('POST', 'auth/forgot', '', { email: b.email });
  const codeB2 = codeIn(await until(() => mailsTo(b)[1]));
  check('Xin mã mới thì mở khoá và mã cũ hết tác dụng', !!codeB2 && codeB2 !== codeB && (await call('POST', 'auth/reset', '', { email: b.email, code: codeB, password: NEW })).status === 400);
  psql(`UPDATE password_reset SET expires_at = now() - interval '1 second' WHERE user_id = '${b.id}'`);
  check('Mã quá 10 phút bị từ chối', (await call('POST', 'auth/reset', '', { email: b.email, code: codeB2, password: NEW })).status === 400 && (await login(call, b.email, OLD)).status === 200);
  psql(`UPDATE password_reset SET expires_at = now() + interval '5 minutes', tries = 0 WHERE user_id = '${b.id}'`);
  const race = await Promise.all([1, 2, 3].map(() => call('POST', 'auth/reset', '', { email: b.email, code: codeB2, password: NEW })));
  check('3 yêu cầu đồng thời với cùng một mã: chỉ 1 thành công', race.filter((r) => r.status === 200).length === 1, race.map((r) => r.status).join());

  // ---- Daily limit
  const c = await user(call, 'c');
  for (let i = 0; i < 6; i++) {
    openGap(c) || 0;
    psql(`INSERT INTO password_reset (user_id, code_hash, expires_at, sent_at, sends) VALUES ('${c.id}', 'x', now(), now() - interval '2 minutes', 4) ON CONFLICT DO NOTHING`);
    if (i === 0) break;
  }
  await call('POST', 'auth/forgot', '', { email: c.email }); // 5th send of the day: allowed
  await until(() => mailsTo(c)[0]);
  openGap(c);
  await call('POST', 'auth/forgot', '', { email: c.email }); // 6th: refused
  await new Promise((r) => setTimeout(r, 1200));
  check('Tối đa 5 lần gửi mã mỗi ngày cho một tài khoản', mailsTo(c).length === 1 && psql(`SELECT sends FROM password_reset WHERE user_id = '${c.id}'`) === '5', `${mailsTo(c).length} thư`);

  // ---- Failed delivery, tunnel, per-IP limit
  reject = true;
  const d = await user(call, 'd');
  const dRes = await call('POST', 'auth/forgot', '', { email: d.email });
  await until(() => psql(`SELECT sent_at IS NULL FROM password_reset WHERE user_id = '${d.id}'`) === 't');
  check('Gửi email lỗi: người dùng vẫn nhận câu trả lời giống nhau, và được xin lại ngay (không bị khoá 60 giây)', dRes.status === 200 && psql(`SELECT sent_at IS NULL FROM password_reset WHERE user_id = '${d.id}'`) === 't');
  reject = false;
  const viaTunnel = await fetch('http://localhost:4111/api/auth/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' }, body: JSON.stringify({ email: a.email }) });
  const viaTunnelReset = await fetch('http://localhost:4111/api/auth/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' }, body: '{}' });
  check('Qua đường hầm Cloudflare, quên/đặt lại mật khẩu đều 404 (chỉ dùng được trên máy này)', viaTunnel.status === 404 && viaTunnelReset.status === 404);
  const call2 = await backend(4112, {});
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await call2('POST', 'auth/forgot', '', { email: ghost })).status);
  check('Quá 10 yêu cầu mã mỗi giờ từ một nơi → 429', codes.slice(0, 10).every((s) => s === 200) && codes.slice(10).every((s) => s === 429), codes.join());
} catch (err) {
  fail++;
  console.error('LỖI:', err);
} finally {
  for (const c of children) c.kill();
  smtp.close();
  if (emails.length) psql(`DELETE FROM app_user WHERE email IN (${emails.map((m) => `'${m}'`).join(',')})`);
}
console.log(`\n${pass}/${pass + fail} đạt`);
process.exit(fail ? 1 : 0);
