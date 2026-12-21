// Real email tests: address verification, one daily email, SMTP failures. Nothing leaves this computer:
// the script starts its own backends (ports 4101–4103) against a fake SMTP server on 127.0.0.1.
// Run: npm run build (in backend/), then node backend/scripts/email-tests.mjs   (needs PostgreSQL in Docker `persoai-postgres`)
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { mailConfig, mailVars, parseHours, inHours, isUndeliverable, parseActionUrl } = require('../dist/reminders/mail-config.js');
const { dailyText, dailyHtml, quickLinks } = require('../dist/reminders/mail-templates.js');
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
async function user(call, tag, domain = 'mail.local') {
  const email = `email-test-${STAMP}-${tag}@${domain}`;
  emails.push(email);
  const r = await call('POST', 'auth/register', '', { email, password: `pw-${STAMP}`, displayName: `Thử ${tag}`, consent: true });
  if (r.status !== 201) throw new Error(`register: ${r.status} ${JSON.stringify(r.json)}`);
  return { id: r.json.user.id, email, cookie: r.cookie };
}
const seedTask = (id) =>
  psql(`WITH g AS (INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${id}', 'csdl', 'email test', '2027-01-01', 'high') RETURNING id),
             p AS (INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) SELECT id, 1, 'active', '2026-11-02', 300 FROM g RETURNING id)
        INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion)
        SELECT id, d::date, '19:00', 45, t, 'x', 'x' FROM p, (VALUES ('${TODAY}', 'Ôn phép nối bảng'), ('2026-11-03', 'Việc quá hạn'), ('${TODAY}', '<b>Nối</b> & "bảng"')) v(d, t)`);
const mailTo = (u) => inbox.filter((m) => m.to === u.email);
const outbox = (u, where = 'TRUE') => psql(`SELECT status, attempts FROM email_outbox WHERE user_id = '${u.id}' AND ${where} ORDER BY id`);

try {
  // ---- Settings (pure functions)
  check('Giờ gửi "7-21" đọc đúng; giá trị sai về mặc định', String(parseHours('8-20')) === '8,20' && String(parseHours('21-7')) === '7,21' && String(parseHours('x')) === '7,21');
  check('06:59 và 21:00 giờ VN không gửi; 07:00 và 20:59 gửi', !inHours([7, 21], Date.parse('2026-12-21T06:59:00+07:00')) && inHours([7, 21], Date.parse('2026-12-21T07:00:00+07:00')) && inHours([7, 21], Date.parse('2026-12-21T20:59:00+07:00')) && !inHours([7, 21], Date.parse('2026-12-21T21:00:00+07:00')));
  check('Địa chỉ mẫu/test bị chặn, địa chỉ thường thì không', ['tung@persoai.demo', 'a@example.test', 'a@example.com'].every(isUndeliverable) && !isUndeliverable('a@mail.local') && !isUndeliverable('a@contest.vn'));
  check('App Password có dấu cách được ghép lại; mặc định là Gmail 465', mailConfig({ MAIL_USER: 'a', MAIL_PASS: 'ab cd ef' }).pass === 'abcdef' && mailConfig({}).host === 'smtp.gmail.com' && mailConfig({}).port === 465);
  check('Chỉ đọc MAIL_* và APP_URL từ file .env (không lấy DEMO_TODAY)', Object.keys(mailVars({}, join(BACKEND, '.env.example'))).every((k) => k.startsWith('MAIL_') || k === 'APP_URL'));

  check('MAIL_ACTION_URL: chỉ nhận https (hoặc http trên máy này), bỏ đường dẫn thừa', parseActionUrl('https://abc.trycloudflare.com/') === 'https://abc.trycloudflare.com' && parseActionUrl('http://abc.com') === '' && parseActionUrl('http://localhost:4000') === 'http://localhost:4000' && parseActionUrl('https://abc.com/x') === '' && parseActionUrl('') === '');
  const sec = [{ title: 'Hôm nay', lines: ['• <b>x</b>'], today: true }];
  const lk = quickLinks('https://h.example', 'T'.repeat(43));
  check('Mẫu email: có nút khi có liên kết, không có khi không; chữ từ CSDL được escape', dailyHtml('A', sec, 'f', lk).includes('href="https://h.example/api/q/') && !dailyHtml('A', sec, 'f').includes('href=') && !dailyText('A', sec, 'f').includes('/api/q/') && dailyHtml('A', sec, 'f', lk).includes('&lt;b&gt;x&lt;/b&gt;') && !dailyHtml('A', sec, 'f', lk).includes('<b>x</b>'));

  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  const call = await backend(4101, {}); // the first one applies schema.sql before the others start
  const [night, sim] = await Promise.all([backend(4102, closedHours()), backend(4103, { MAIL_USER: '', MAIL_PASS: '' })]);

  // ---- Verification
  const a = await user(call, 'a');
  seedTask(a.id);
  check('Chưa xác minh: không bật được nhắc qua email (409)', (await call('PUT', 'notifications/settings', a.cookie, { emailReminders: true })).status === 409);
  const before = (await call('GET', 'notifications', a.cookie)).json;
  check('GET /notifications báo chưa xác minh, máy chủ mail thật', before.emailVerified === false && before.emailReminders === false && before.mailReal === true && before.email === a.email);
  check('Chưa đăng nhập: gửi mã và xác minh đều 401', (await call('POST', 'notifications/email/code', '')).status === 401 && (await call('POST', 'notifications/email/verify', '', { code: '000000' })).status === 401);
  const sent = await call('POST', 'notifications/email/code', a.cookie);
  const code = /là: (\d{6})/.exec(mailTo(a)[0]?.text ?? '')?.[1];
  check('Gửi mã: email tới đúng địa chỉ, có mã 6 số', sent.status === 200 && sent.json.simulated === false && mailTo(a).length === 1 && !!code, JSON.stringify(sent));
  check('Phản hồi API và CSDL không chứa mã', !JSON.stringify(sent.json).includes(code) && psql(`SELECT COUNT(*) FROM email_outbox WHERE user_id = '${a.id}' AND body LIKE '%${code}%'`) === '0');
  check('Gửi lại ngay → 429', (await call('POST', 'notifications/email/code', a.cookie)).status === 429);
  const wrong = code === '123456' ? '654321' : '123456';
  check('Mã sai → 400', (await call('POST', 'notifications/email/verify', a.cookie, { code: wrong })).status === 400);
  const b = await user(call, 'b');
  check('Mã của người khác → 400', (await call('POST', 'notifications/email/verify', b.cookie, { code })).status === 400);
  const ok = await call('POST', 'notifications/email/verify', a.cookie, { code });
  check('Mã đúng → xác minh và bật nhắc', ok.status === 200 && ok.json.emailReminders === true);
  check('Dùng lại mã cũ → 400', (await call('POST', 'notifications/email/verify', a.cookie, { code })).status === 400);

  await call('POST', 'notifications/email/code', b.cookie);
  const codeB = /là: (\d{6})/.exec(mailTo(b)[0].text)[1];
  const wrongB = codeB === '123456' ? '654321' : '123456';
  await Promise.all(Array.from({ length: 8 }, () => call('POST', 'notifications/email/verify', b.cookie, { code: wrongB })));
  check('Sai quá 5 lần: mã đúng cũng bị từ chối', (await call('POST', 'notifications/email/verify', b.cookie, { code: codeB })).status === 400);
  psql(`UPDATE email_code SET sent_at = now() - interval '2 minutes', sends = 5 WHERE user_id = '${b.id}'`);
  check('Quá 5 lần gửi trong ngày → 429', (await call('POST', 'notifications/email/code', b.cookie)).status === 429);
  psql(`UPDATE email_code SET sends = 1 WHERE user_id = '${b.id}'`);
  await call('POST', 'notifications/email/code', b.cookie);
  const codeB2 = /là: (\d{6})/.exec(mailTo(b).at(-1).text)[1];
  psql(`UPDATE email_code SET expires_at = now() - interval '1 second' WHERE user_id = '${b.id}'`);
  check('Mã hết hạn → 400', mailTo(b).length === 2 && (await call('POST', 'notifications/email/verify', b.cookie, { code: codeB2 })).status === 400);

  // ---- Daily email
  await Promise.all(Array.from({ length: 5 }, () => call('GET', 'notifications', a.cookie)));
  await until(() => outbox(a, `dedupe_key = 'daily:${TODAY}'`) === 'sent|1');
  await call('GET', 'notifications', a.cookie);
  const daily = mailTo(a).slice(1);
  check('Mở app nhiều lần cùng lúc: đúng 1 email nhắc trong ngày', daily.length === 1, `${daily.length}`);
  check('Email gộp đủ việc hôm nay (giờ, tên, số phút) và việc quá hạn', /19:00: Ôn phép nối bảng \(45 phút\)/.test(daily[0]?.text) && /Việc quá hạn/.test(daily[0]?.text), daily[0]?.text);
  check('Vẫn có đủ thông báo riêng trong ứng dụng', (await call('GET', 'notifications', a.cookie)).json.items.length >= 2);

  // ---- Buttons in the daily email
  const base = 'http://localhost:4101';
  const hrefs = [...(daily[0]?.html ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const linkOf = (k) => hrefs.find((l) => l.endsWith(`?a=${k}`));
  const tokenOf = (l) => /\/api\/q\/([A-Za-z0-9_-]{43})\?/.exec(l ?? '')?.[1];
  const token = tokenOf(linkOf('busy'));
  const at = (t, q = '') => `${base}/api/q/${t}${q}`;
  const form = (fields) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });
  const states = (u, day = TODAY) => psql(`SELECT string_agg(t.status || ':' || coalesce(t.miss_reason, ''), ',' ORDER BY t.id) FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE g.user_id = '${u.id}' AND t.date = '${day}' AND t.makeup_of IS NULL`);
  const taskCount = (u) => psql(`SELECT COUNT(*) FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE g.user_id = '${u.id}'`);
  check('Email HTML có câu hỏi và 3 nút (bận, ốm, vẫn làm) dùng chung một mã', ['busy', 'sick', 'ok'].every((k) => !!tokenOf(linkOf(k))) && new Set(['busy', 'sick', 'ok'].map((k) => tokenOf(linkOf(k)))).size === 1 && /Hôm nay bạn có việc đột xuất không\?/.test(daily[0].html), hrefs.join(' '));
  check('Bản văn bản của email cũng có đủ 3 liên kết', ['busy', 'sick', 'ok'].every((k) => daily[0].text.includes(linkOf(k))));
  check('Tên việc có ký tự HTML được escape trong email', daily[0].html.includes('&lt;b&gt;Nối&lt;/b&gt;') && !daily[0].html.includes('<b>Nối</b>'));
  check('CSDL chỉ giữ mã băm: không có mã, không có link trong hộp thư đi', psql(`SELECT COUNT(*) FROM quick_link WHERE token_hash = '${token}'`) === '0' && psql(`SELECT length(token_hash) FROM quick_link WHERE user_id = '${a.id}'`) === '64' && psql(`SELECT COUNT(*) FROM email_outbox WHERE user_id = '${a.id}' AND body LIKE '%/api/q/%'`) === '0');

  const x = await user(call, 'x');
  seedTask(x.id);
  const tasksBefore = taskCount(a);
  const open = await fetch(at(token, '?a=busy'));
  const openHtml = await open.text();
  check('GET nút "bận": chỉ hiện trang xác nhận, chưa đổi gì', open.status === 200 && openHtml.includes('Xác nhận') && states(a) === 'planned:,planned:');
  check('Trang không chạy mã lạ: tên việc được escape, có CSP và no-store', openHtml.includes('&lt;b&gt;Nối&lt;/b&gt; &amp; &quot;bảng&quot;') && !openHtml.includes('<b>Nối</b>') && /default-src 'none'/.test(open.headers.get('content-security-policy') ?? '') && open.headers.get('cache-control') === 'no-store');
  check('GET nút "vẫn làm": không đổi gì', (await fetch(at(token, '?a=ok'))).status === 200 && states(a) === 'planned:,planned:');
  const confirm = await fetch(at(token), form({ step: 'confirm', a: 'busy' }));
  check('POST xác nhận: chuyển sang trang chọn ngày, 2 việc hôm nay thành "bỏ lỡ vì bận", việc quá hạn không đụng tới', confirm.status === 303 && confirm.headers.get('location') === `/api/q/${token}?s=makeup` && states(a) === 'skipped:busy,skipped:busy' && states(a, '2026-11-03') === 'planned:', `${confirm.status} ${states(a)}`);
  const mk = await (await fetch(at(token, '?s=makeup'))).text();
  const ids = [...mk.matchAll(/name="d_(\d+)" value=""/g)].map((m) => m[1]);
  const date0 = new RegExp(`name="d_${ids[0]}" value="(\\d{4}-\\d{2}-\\d{2})"`).exec(mk)?.[1];
  check('Trang làm bù liệt kê 2 việc, mỗi việc có ngày gợi ý (không đề xuất lại hôm nay) và lựa chọn "để sau"', ids.length === 2 && !!date0 && date0 !== TODAY && !mk.includes(`value="${TODAY}"`), `${ids} ${date0}`);
  const saved = await fetch(at(token), form({ step: 'makeup', [`d_${ids[0]}`]: date0 ?? '', [`d_${ids[1]}`]: '' }));
  const done = await (await fetch(at(token, '?s=done'))).text();
  check('Chọn ngày cho việc 1, để sau việc 2: tạo đúng 1 buổi làm bù', saved.status === 303 && psql(`SELECT COUNT(*) FROM task WHERE makeup_of = ${ids[0]}`) === '1' && psql(`SELECT COUNT(*) FROM task WHERE makeup_of = ${ids[1]}`) === '0' && done.includes('làm bù') && done.includes('chưa xếp'), done.slice(-300));
  const after = taskCount(a);
  await fetch(at(token), form({ step: 'confirm', a: 'sick' }));
  check('Bấm lại xác nhận: không đổi gì thêm, trang báo hết việc để dời', taskCount(a) === after && Number(after) === Number(tasksBefore) + 1 && states(a) === 'skipped:busy,skipped:busy' && (await (await fetch(at(token, '?a=busy'))).text()).includes('Không còn việc để dời'));
  check('Mã của người này không đụng tới tài khoản khác', states(x) === 'planned:,planned:');
  check('Mã sai hoặc sai độ dài → 404', (await fetch(at('x'.repeat(43)))).status === 404 && (await fetch(at('abc'))).status === 404 && (await fetch(at(token), { method: 'POST', redirect: 'manual', body: 'step=confirm&a=busy', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status === 303);
  check('Bước không hợp lệ → 400', (await fetch(at(token), form({ step: 'xoa' }))).status === 400);
  psql(`UPDATE quick_link SET expires_at = now() - interval '1 minute' WHERE user_id = '${a.id}'`);
  const exp = await fetch(at(token, '?a=ok'));
  psql(`UPDATE quick_link SET expires_at = now() + interval '1 hour', day = '2026-11-04' WHERE user_id = '${a.id}'`);
  const oldDay = await fetch(at(token, '?a=ok'));
  psql(`UPDATE quick_link SET day = '${TODAY}' WHERE user_id = '${a.id}'`);
  check('Mã hết hạn hoặc của ngày khác → 410; khôi phục thì dùng lại được', exp.status === 410 && oldDay.status === 410 && (await fetch(at(token, '?a=ok'))).status === 200);

  // ---- Closed hours, then SMTP failure and retry
  const verified = (u) => psql(`UPDATE app_user SET email_verified_at = now(), email_reminders = TRUE WHERE id = '${u.id}'`);
  const c = await user(night, 'c');
  seedTask(c.id);
  verified(c);
  await night('GET', 'notifications', c.cookie);
  await new Promise((r) => setTimeout(r, 1000));
  check('Ngoài giờ gửi: có thông báo trong app, không có email', outbox(c) === '' && psql(`SELECT COUNT(*) FROM notification WHERE user_id = '${c.id}'`) !== '0');

  const d = await user(call, 'd');
  seedTask(d.id);
  verified(d);
  reject = true;
  await call('GET', 'notifications', d.cookie);
  check('SMTP từ chối: app vẫn chạy, ghi trạng thái failed', (await until(() => outbox(d) === 'failed|1')) === true, outbox(d));
  const e = await user(call, 'e');
  check('Gửi mã lỗi → 503', (await call('POST', 'notifications/email/code', e.cookie)).status === 503);
  reject = false;
  check('Sau lỗi: gửi mã lại được ngay', (await call('POST', 'notifications/email/code', e.cookie)).status === 200);
  await call('GET', 'notifications', d.cookie);
  await new Promise((r) => setTimeout(r, 1000));
  check('Email nhắc lỗi: chưa tới 30 phút thì chưa gửi lại', outbox(d) === 'failed|1');
  psql(`UPDATE email_outbox SET created_at = now() - interval '31 minutes' WHERE user_id = '${d.id}'`);
  await call('GET', 'notifications', d.cookie);
  check('Sau 30 phút: gửi lại thành công', (await until(() => outbox(d) === 'sent|2')) === true && mailTo(d).length === 1, outbox(d));
  const dLink = [...(mailTo(d)[0]?.html ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1]).find((l) => l.endsWith('?a=ok'));
  check('Email gửi lại sau lỗi có nút dùng được (mã được tạo lại đúng lúc gửi)', !!dLink && (await fetch(dLink)).status === 200);

  // ---- Addresses that must never get real mail, and simulated mode
  const t = await user(call, 't', 'example.test');
  const rt = await call('POST', 'notifications/email/code', t.cookie);
  check('Tài khoản test: giả lập dù đã có máy chủ mail', rt.json?.simulated === true && mailTo(t).length === 0 && outbox(t) === 'simulated|1');
  const s = await user(sim, 's');
  const rs = await sim('POST', 'notifications/email/code', s.cookie);
  check('Chưa cấu hình MAIL_*: giả lập như cũ, không gửi đi', rs.json?.simulated === true && mailTo(s).length === 0 && outbox(s) === 'simulated|1' && (await sim('GET', 'notifications', s.cookie)).json.mailReal === false);

  // ---- Tunnel gate and rate limit
  const fwd = { 'x-forwarded-for': '203.0.113.7' };
  const through = await Promise.all(['health', 'auth/me', 'documents'].map((p) => fetch(`${base}/api/${p}`, { headers: fwd })));
  const texts = await Promise.all(through.map((r) => r.text()));
  const viaOk = await fetch(linkOf('ok'), { headers: fwd });
  const viaBad = await fetch(at('z'.repeat(43)), { headers: fwd });
  check('Qua đường hầm (có x-forwarded-for): các API khác đều 404 "Not found"', through.every((r) => r.status === 404) && texts.every((t) => t === 'Not found'), through.map((r) => r.status).join());
  check('Qua đường hầm: link nút vẫn dùng được, mã sai vẫn tới trang lỗi của chức năng', viaOk.status === 200 && (await viaBad.text()).includes('Liên kết không hợp lệ'));
  check('Truy cập trực tiếp trên máy (không qua đường hầm) vẫn dùng được API', (await fetch(`${base}/api/health`)).status === 200);
  const codes = [];
  for (let i = 0; i < 70; i++) codes.push((await fetch(`http://localhost:4102/api/q/${'b'.repeat(43)}`)).status);
  check('Quá 60 lượt/phút từ một nơi → 429', codes[0] === 404 && codes.includes(429), `${codes.filter((c) => c === 429).length} lần 429`);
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

/** A one-hour window 12 hours away from now (Vietnam time), so "now" is always outside it. */
function closedHours() {
  const h = (new Date(Date.now() + 7 * 3600_000).getUTCHours() + 12) % 24;
  return { MAIL_HOURS: `${h}-${h + 1}` };
}
