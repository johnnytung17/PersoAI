// What keeps the published app standing: wrong-login floods, large bodies from strangers, sessions across a restart, slow
// requests behind Cloudflare, daily backups. Starts its own backend (port 4142) and a fake ai-service.
// Run: npm run build, then node scripts/beta-hardening-tests.mjs   (DATABASE_URL + DB_CONTAINER for a test database)
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const DB = process.env.DB || 'persoai';
const PORT = 4142;
const HOST = 'beta.example.test';
const STAMP = Date.now();
const PASSWORD = `hard-pw-${STAMP}`;
const mail = (who) => `hard-${who}-${STAMP}@example.test`;
const psql = (sql) => execFileSync('docker', ['exec', CONTAINER, 'psql', '-U', 'persoai', '-d', DB, '-qAt', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
};

/* ---- Fake ai-service: reading a file whose name contains "slow" takes 2.5 s ---- */
let ingested = 0;
const ai = createServer((req, res) => {
  const parts = [];
  req.on('data', (d) => parts.push(d));
  req.on('end', async () => {
    const reply = (status, o) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    if (!req.url.startsWith('/ingest')) return reply(200, {});
    const { filename } = JSON.parse(Buffer.concat(parts).toString() || '{}');
    if (filename?.includes('slow')) await sleep(2500);
    ingested++;
    reply(200, { chunks: 3, pages: 1 });
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const backups = mkdtempSync(join(tmpdir(), 'persoai-backup-'));
writeFileSync(join(backups, 'persoai-auto-2020-01-01.dump'), 'old');
writeFileSync(join(backups, 'truoc-beta-20200101.dump'), 'mine');

let child;
async function start() {
  const env = {
    ...process.env, PORT: String(PORT), PY_URL: `http://127.0.0.1:${ai.address().port}`, REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '', GOOGLE_CLIENT_ID: '',
    BETA_INVITE: '', PUBLIC_URL: `https://${HOST}`, LONG_REQUEST_MS: '1000', BACKUP_DIR: backups, DB_CONTAINER: CONTAINER,
  };
  delete env.AUTH_SECRET;
  child = spawn(process.execPath, ['dist/main.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (log += d));
  for (const end = Date.now() + 60_000; ; await sleep(100)) {
    if (child.exitCode !== null || Date.now() > end) throw new Error(`backend did not start:\n${log}`);
    const r = await fetch(`http://localhost:${PORT}/api/health`).then((x) => x.json(), () => null);
    if (r?.database?.includes(': connected')) return;
  }
}

function call(method, path, { body, raw, cookie, ip = '198.51.100.1', headers = {} } = {}) {
  return new Promise((resolve) => {
    const data = raw ?? (body === undefined ? null : JSON.stringify(body));
    const t = Date.now();
    const req = request(
      {
        host: '127.0.0.1', port: PORT, method, path: `/api${path}`, agent: false,
        headers: { Host: HOST, 'X-Forwarded-For': ip, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      },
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
          resolve({ status: res.statusCode, json, ms: Date.now() - t, cookie: (res.headers['set-cookie'] ?? [])[0]?.split(';')[0] });
        });
      },
    );
    req.on('error', (e) => resolve({ status: 0, error: e.code, ms: Date.now() - t }));
    req.end(data);
  });
}
const register = async (who) => (await call('POST', '/auth/register', { body: { email: mail(who), password: PASSWORD, displayName: 'Hard', consent: true } })).cookie;
const LONG = { 'X-Long-Request': '1' };
const doc = (name, content = 'Khoa chinh la gi') => ({ name, kind: 'Tham khảo', size: content.length, contentB64: Buffer.from(content).toString('base64') });

try {
  await start();
  const a = await register('a');
  const b = await register('b');

  console.log('## Đăng nhập sai hàng loạt');
  let worst = 0;
  let stop = false;
  const probe = (async () => {
    while (!stop) {
      worst = Math.max(worst, (await call('GET', '/auth/me', { cookie: a, ip: '198.51.100.9' })).ms);
      await sleep(20);
    }
  })();
  const flood = Promise.all(Array.from({ length: 120 }, (_, i) => call('POST', '/auth/login', { body: { email: `no${i}@example.test`, password: 'sai' }, ip: `192.0.2.${i % 4}` })));
  await sleep(300);
  const owner = await call('POST', '/auth/login', { body: { email: mail('a'), password: PASSWORD }, ip: '198.51.100.7' });
  const results = await flood;
  stop = true;
  await probe;
  check('120 lượt sai cùng lúc: không có lỗi 500', results.every((r) => r.status === 401 || r.status === 429), [...new Set(results.map((r) => r.status))].join());
  check('Yêu cầu khác không phải chờ (dưới 1 giây)', worst < 1000, `${worst} ms`);
  check('Người dùng thật ở địa chỉ khác đăng nhập được trong 4 giây', owner.status === 200 && owner.ms < 4000, `${owner.status}, ${owner.ms} ms`);
  console.log(`      (chờ lâu nhất ${worst} ms, đăng nhập thật ${owner.ms} ms)`);

  console.log('## Nội dung lớn');
  const big = JSON.stringify({ x: 'a'.repeat(20 * 1024 * 1024) });
  let r = await call('POST', '/documents', { raw: big });
  check('20 MB không có phiên → 401, không phải lỗi kết nối', r.status === 401, `${r.status} ${r.error}`);
  r = await call('POST', '/auth/login', { raw: JSON.stringify({ email: 'x'.repeat(300 * 1024), password: 'x' }) });
  check('300 KB ở trang đăng nhập → bị từ chối', r.status === 401, `${r.status}`);
  r = await call('POST', '/auth/login', { raw: '{"email":' });
  check('JSON hỏng → 400', r.status === 400, `${r.status}`);
  r = await call('POST', '/documents', { cookie: a, body: doc('lon.txt', 'a'.repeat(10 * 1024 * 1024)) });
  check('Có phiên → tải file 10 MB bình thường', r.status === 201 && ingested === 1, `${r.status} ${JSON.stringify(r.json)?.slice(0, 120)}`);

  console.log('## Yêu cầu lâu');
  r = await call('POST', '/documents', { cookie: a, body: doc('slow-1.txt'), headers: LONG });
  check('Quá thời gian chờ → 202 và mã việc', r.status === 202 && typeof r.json?.job === 'string' && r.ms < 2000, `${r.status} ${r.ms} ms`);
  const job = r.json?.job;
  check('Người khác không lấy được kết quả', (await call('GET', `/jobs/${job}`, { cookie: b })).status === 404);
  check('Không đăng nhập → 401', (await call('GET', `/jobs/${job}`)).status === 401);
  let polls = 0;
  do r = await call('GET', `/jobs/${job}`, { cookie: a });
  while (r.json?.job === job && ++polls < 10);
  check('Hỏi lại thì nhận đúng danh sách tài liệu, file đã xong', r.status === 200 && JSON.stringify(r.json).includes('slow-1.txt') && psql(`SELECT status FROM document WHERE name = 'slow-1.txt' ORDER BY id DESC LIMIT 1`) === 'indexed', `${r.status}`);
  r = await call('POST', '/documents', { cookie: a, body: doc('slow-1.txt'), headers: LONG });
  check('Lỗi nhanh vẫn trả thẳng đúng mã lỗi', r.status === 400 && /cùng tên/.test(r.json?.message), `${r.status}`);
  r = await call('POST', '/documents', { cookie: a, body: doc('slow-2.txt') });
  check('Không gửi X-Long-Request → vẫn chờ như cũ', r.status === 201 && r.ms > 2000, `${r.status} ${r.ms} ms`);

  console.log('## Giới hạn tài liệu');
  const uid = psql(`SELECT id FROM app_user WHERE email = '${mail('b')}'`);
  psql(`INSERT INTO document (owner_id, course_id, name, kind, status) SELECT '${uid}', 'csdl', 'x' || i || '.txt', 'reference', CASE WHEN i <= 49 THEN 'indexed' ELSE 'failed' END FROM generate_series(1, 55) i`);
  check('Tài liệu thứ 50 vẫn tải được (bản lỗi không tính)', (await call('POST', '/documents', { cookie: b, body: doc('thu-50.txt') })).status === 201);
  r = await call('POST', '/documents', { cookie: b, body: doc('thu-51.txt') });
  check('Tài liệu thứ 51 bị từ chối, có hướng dẫn', r.status === 400 && /tối đa 50 tài liệu/.test(r.json?.message), `${r.status} ${r.json?.message}`);

  console.log('## Khởi động lại');
  child.kill();
  await new Promise((ok) => child.once('exit', ok));
  // The first copy was made before the tables of a new test database existed.
  for (const f of readdirSync(backups)) if (/^persoai-auto-(?!2020)/.test(f)) rmSync(join(backups, f));
  await start();
  check('Phiên cũ vẫn dùng được', (await call('GET', '/auth/me', { cookie: a })).status === 200);
  await call('POST', '/auth/logout', { cookie: a });
  check('Phiên đã đăng xuất thì không', (await call('GET', '/auth/me', { cookie: a })).status === 401);

  console.log('## Sao lưu');
  const copy = () => readdirSync(backups).find((f) => /^persoai-auto-(?!2020).*\.dump$/.test(f));
  for (const end = Date.now() + 30_000; !copy() && Date.now() < end; ) await sleep(200);
  check('Có bản sao lưu hôm nay, mở được và có bảng app_user', !!copy() && execFileSync('docker', ['exec', '-i', CONTAINER, 'pg_restore', '--list'], { input: readFileSync(join(backups, copy())), encoding: 'utf8' }).includes('TABLE DATA public app_user'));
  check('Bản tự động quá 14 ngày bị xoá, file khác giữ nguyên', !existsSync(join(backups, 'persoai-auto-2020-01-01.dump')) && existsSync(join(backups, 'truoc-beta-20200101.dump')));
} catch (e) {
  fail++;
  console.log(`FAIL  ${e.stack}`);
} finally {
  child?.kill();
  ai.close();
  psql(`DELETE FROM document WHERE owner_id IN (SELECT id FROM app_user WHERE email LIKE 'hard-%-${STAMP}@example.test'); DELETE FROM app_user WHERE email LIKE 'hard-%-${STAMP}@example.test'`);
  rmSync(backups, { recursive: true, force: true });
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exitCode = fail ? 1 : 0;
}
