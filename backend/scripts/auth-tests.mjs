// Login and cross-access tests (AUTH-01..03, NFR-07, NFR-08) against a running backend.
// Run: node scripts/auth-tests.mjs   (needs backend :4000, PostgreSQL in Docker `persoai-postgres`, seeded with Tùng/Lan)
// Environment variables: API (default http://localhost:4000), AUTH_SECRET (if set for the backend, used to check session expiry).
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://localhost:4000';
const DEMO_PASSWORD = 'demo1234';
const STAMP = Date.now();
const NEW_EMAIL = `auth-test-${STAMP}@example.test`;

let pass = 0;
let fail = 0;
const out = [];
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`;
  out.push(line);
  console.log(line);
}
function section(t) {
  out.push('', `## ${t}`);
  console.log(`\n## ${t}`);
}

/** Small client that keeps cookies like a browser. */
function client() {
  let cookie = '';
  return {
    get cookie() {
      return cookie;
    },
    set cookie(v) {
      cookie = v;
    },
    async call(method, path, body) {
      const res = await fetch(`${API}/api${path}`, {
        method,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const raw = res.headers.getSetCookie?.() ?? [];
      const set = raw.find((c) => c.startsWith('persoai_session='));
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON */
      }
      return { status: res.status, json, setCookie: set };
    },
  };
}

function psql(sql) {
  return execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-U', 'persoai', '-d', 'persoai', '-At', '-c', sql], { encoding: 'utf8' }).trim();
}

async function main() {
  out.push(`Auth tests — ${new Date().toISOString()} — ${API}`);

  /* ---- AUTH-02: when not logged in, every data API returns 401 ---- */
  section('AUTH-02 · chưa đăng nhập bị chặn');
  const anon = client();
  const protectedRoutes = [
    ['GET', '/auth/me'], ['GET', '/today'], ['POST', '/logs', {}], ['GET', '/plan/current'], ['POST', '/plan/drafts'],
    ['POST', '/plan/1/confirm'], ['PUT', '/tasks/1', {}], ['GET', '/goals'], ['POST', '/goals', {}], ['GET', '/documents'],
    ['POST', '/documents', {}], ['DELETE', '/documents/1'], ['GET', '/reports'], ['GET', '/reports/2026-10-26'],
    ['POST', '/reports/2026-10-26/generate'], ['POST', '/suggestions/1/decision', {}], ['GET', '/profile'], ['POST', '/profile', {}],
    ['POST', '/qa/ask', { question: 'x' }], ['POST', '/plan/validate', {}],
  ];
  for (const [m, p, b] of protectedRoutes) {
    const r = await anon.call(m, p, b);
    check(`${m} ${p} → 401`, r.status === 401, `status ${r.status}`);
  }
  const health = await anon.call('GET', '/health');
  check('GET /health công khai → 200', health.status === 200);

  /* ---- AUTH-01: login ---- */
  section('AUTH-01 · đăng nhập / đăng ký / đăng xuất');
  const bad = await client().call('POST', '/auth/login', { email: 'tung@persoai.demo', password: 'sai-mat-khau' });
  check('Sai mật khẩu → 401, không cấp cookie', bad.status === 401 && !bad.setCookie, `status ${bad.status}`);
  const ghost = await client().call('POST', '/auth/login', { email: 'khong-ton-tai@example.test', password: 'whatever12' });
  check('Email không tồn tại → 401 cùng thông báo với sai mật khẩu', ghost.status === 401 && ghost.json?.message === bad.json?.message);

  const tung = client();
  const ok = await tung.call('POST', '/auth/login', { email: 'Tung@PersoAI.demo ', password: DEMO_PASSWORD });
  check('Đăng nhập Tùng (email không phân biệt hoa thường) → 200', ok.status === 200 && ok.json?.user?.id === 'u-tung', `status ${ok.status}`);
  check('Cookie phiên là HttpOnly, SameSite=Lax, Max-Age 8 giờ', /HttpOnly/i.test(ok.setCookie ?? '') && /SameSite=Lax/i.test(ok.setCookie ?? '') && /Max-Age=28800/.test(ok.setCookie ?? ''), ok.setCookie?.replace(/=[^;]+;/, '=<token>;'));
  check('Phản hồi đăng nhập không chứa mật khẩu/hash', !JSON.stringify(ok.json).includes('hash') && !JSON.stringify(ok.json).includes(DEMO_PASSWORD));
  const me = await tung.call('GET', '/auth/me');
  check('GET /auth/me trả đúng người dùng, hasProfile = true', me.status === 200 && me.json?.user?.displayName === 'Tùng' && me.json?.user?.hasProfile === true);
  const slid = await tung.call('GET', '/today');
  check('Request hợp lệ gia hạn phiên (cookie mới)', slid.status === 200 && Boolean(slid.setCookie));

  const lan = client();
  const lanLogin = await lan.call('POST', '/auth/login', { email: 'lan@persoai.demo', password: DEMO_PASSWORD });
  check('Đăng nhập Lan → 200, hasProfile = false', lanLogin.status === 200 && lanLogin.json?.user?.hasProfile === false);

  const tampered = client();
  tampered.cookie = tung.cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
  check('Cookie bị sửa chữ ký → 401', (await tampered.call('GET', '/today')).status === 401);
  const broken = client();
  broken.cookie = 'persoai_session=%';
  check('Cookie sai định dạng → 401, không phải 500', (await broken.call('GET', '/today')).status === 401);
  const forged = client();
  const payload = Buffer.from(JSON.stringify({ u: 'u-tung', exp: Date.now() + 1e9 })).toString('base64url');
  forged.cookie = `persoai_session=${payload}.${'x'.repeat(43)}`;
  check('Cookie tự dựng cho u-tung (không có khoá) → 401', (await forged.call('GET', '/today')).status === 401);

  // Register
  const reg = client();
  check('Đăng ký: email sai định dạng → 400', (await reg.call('POST', '/auth/register', { email: 'abc', password: 'matkhau-thu-123', consent: true })).status === 400);
  check('Đăng ký: mật khẩu < 8 ký tự → 400', (await reg.call('POST', '/auth/register', { email: NEW_EMAIL, password: '1234567', consent: true })).status === 400);
  check('Đăng ký: chưa đồng ý điều khoản → 400', (await reg.call('POST', '/auth/register', { email: NEW_EMAIL, password: 'matkhau-thu-123' })).status === 400);
  check('Đăng ký: email đã có (Tùng) → 409', (await reg.call('POST', '/auth/register', { email: 'tung@persoai.demo', password: 'matkhau-thu-123', consent: true })).status === 409);
  const created = await reg.call('POST', '/auth/register', { email: NEW_EMAIL, password: 'matkhau-thu-123', displayName: 'Người thử', consent: true });
  check('Đăng ký hợp lệ → 201, có phiên luôn', created.status === 201 && Boolean(reg.cookie), `status ${created.status}`);
  const stored = psql(`SELECT password_hash FROM app_user WHERE email = '${NEW_EMAIL}'`);
  check('CSDL chỉ có bcrypt hash, không có mật khẩu gốc (AUTH-01, NFR-07)', /^\$2[aby]\$12\$.{53}$/.test(stored) && !stored.includes('matkhau-thu-123'), stored.slice(0, 7) + '…');
  const relogin = await client().call('POST', '/auth/login', { email: NEW_EMAIL, password: 'matkhau-thu-123' });
  check('Đăng nhập lại bằng tài khoản vừa tạo → 200', relogin.status === 200);
  check('Người mới: hồ sơ trống (hasProfile = false), không có dữ liệu', (await reg.call('GET', '/auth/me')).json?.user?.hasProfile === false);

  // Log out
  const out1 = client();
  await out1.call('POST', '/auth/login', { email: 'tung@persoai.demo', password: DEMO_PASSWORD });
  const lo = await out1.call('POST', '/auth/logout');
  check('Đăng xuất → 200, cookie bị xoá', lo.status === 200 && out1.cookie === '', `cookie sau đăng xuất: "${out1.cookie}"`);
  check('Sau đăng xuất /today → 401', (await out1.call('GET', '/today')).status === 401);

  // A copy of the cookie taken before logging out must stop working too; another session of the same account stays.
  const out2 = client();
  await out2.call('POST', '/auth/login', { email: 'tung@persoai.demo', password: DEMO_PASSWORD });
  const copy = out2.cookie;
  const out3 = client();
  await out3.call('POST', '/auth/login', { email: 'tung@persoai.demo', password: DEMO_PASSWORD });
  await out2.call('POST', '/auth/logout');
  out2.cookie = copy;
  check('Cookie chép trước khi đăng xuất → 401', (await out2.call('GET', '/auth/me')).status === 401);
  check('Phiên khác của cùng tài khoản vẫn dùng được', (await out3.call('GET', '/auth/me')).status === 200);

  /* ---- AUTH-03: 10 cross-access scenarios (Lan and a new user try to read/write Tùng's data) ---- */
  section('AUTH-03 · truy cập chéo (người dùng B thao tác lên id của Tùng)');
  const plan = (await tung.call('GET', '/plan/current')).json;
  const tungPlanId = plan?.plan?.id;
  const tungTaskId = plan?.days?.flatMap((d) => d.tasks)?.[0]?.id ?? '103';
  const before = {
    docs: psql(`SELECT COUNT(*) FROM document WHERE owner_id = 'u-tung'`),
    logs: psql(`SELECT COUNT(*) FROM study_log WHERE user_id = 'u-tung'`),
    goals: psql(`SELECT COUNT(*) FROM goal WHERE user_id = 'u-tung'`),
    tasks: psql(`SELECT md5(string_agg(t.id || t.title || t.minutes || t.date, ',' ORDER BY t.id)) FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE g.user_id = 'u-tung'`),
    plans: psql(`SELECT COUNT(*) || '/' || COUNT(*) FILTER (WHERE p.status = 'active') FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = 'u-tung'`),
    sugg: psql(`SELECT string_agg(s.status, ',' ORDER BY s.id) FROM suggestion s JOIN report r ON r.id = s.report_id WHERE r.user_id = 'u-tung'`),
    prof: psql(`SELECT COUNT(*) FROM profile_version WHERE user_id = 'u-tung'`),
  };
  check('Chuẩn bị: lấy được id kế hoạch/nhiệm vụ của Tùng', Boolean(tungPlanId) && Boolean(tungTaskId), `plan ${tungPlanId}, task ${tungTaskId}`);

  for (const [label, who] of [['Lan', lan], ['Người mới', reg]]) {
    const t = await who.call('GET', '/today');
    check(`[${label}] 1. GET /today không lộ nhiệm vụ của Tùng`, t.status === 200 && t.json?.task === null && t.json?.others?.length === 0);
    // Only the built-in documents of the course (shared by every account) are listed, never Tùng's own uploads.
    const docs = (await who.call('GET', '/documents')).json;
    check(`[${label}] 2. GET /documents → chỉ có tài liệu có sẵn của môn, không lộ tài liệu của Tùng`, Array.isArray(docs) && docs.every((d) => d.shared === true) && !docs.some((d) => ['1', '2', '3', '4'].includes(d.id)), `${docs?.length} tài liệu có sẵn`);
    check(`[${label}] 3. DELETE /documents/1 (của Tùng) → 404`, (await who.call('DELETE', '/documents/1')).status === 404);
    check(`[${label}] 4. POST /logs vào nhiệm vụ của Tùng → 404`, (await who.call('POST', '/logs', { taskId: tungTaskId, status: 'Xong', minutes: 10 })).status === 404);
    check(`[${label}] 5. PUT /tasks/${tungTaskId} của Tùng → 404`, (await who.call('PUT', `/tasks/${tungTaskId}`, { title: 'hack', minutes: 1, date: '2026-11-05' })).status === 404);
    check(`[${label}] 6. POST /plan/${tungPlanId}/confirm của Tùng → 404`, (await who.call('POST', `/plan/${tungPlanId}/confirm`)).status === 404);
    check(`[${label}] 7. POST /suggestions/1/decision của Tùng → 404`, (await who.call('POST', '/suggestions/1/decision', { decision: 'accepted' })).status === 404);
    check(`[${label}] 8. GET /goals → rỗng; GET /profile → null`, (await who.call('GET', '/goals')).json?.length === 0 && (await who.call('GET', '/profile')).json === null);
    const pl = await who.call('GET', '/plan/current');
    const dr = await who.call('POST', '/plan/drafts');
    check(`[${label}] 9. GET /plan/current và POST /plan/drafts → 404 (không có kế hoạch của mình)`, pl.status === 404 && dr.status === 404);
    const rp = await who.call('POST', '/reports/2026-10-26/generate');
    check(`[${label}] 10. Báo cáo tuần chỉ tính dữ liệu của mình (0 nhiệm vụ, 0 nhật ký)`, rp.status === 200 && rp.json?.snapshot?.total === 0 && rp.json?.logCount === 0, JSON.stringify(rp.json?.snapshot));
  }

  const after = {
    docs: psql(`SELECT COUNT(*) FROM document WHERE owner_id = 'u-tung'`),
    logs: psql(`SELECT COUNT(*) FROM study_log WHERE user_id = 'u-tung'`),
    goals: psql(`SELECT COUNT(*) FROM goal WHERE user_id = 'u-tung'`),
    tasks: psql(`SELECT md5(string_agg(t.id || t.title || t.minutes || t.date, ',' ORDER BY t.id)) FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE g.user_id = 'u-tung'`),
    plans: psql(`SELECT COUNT(*) || '/' || COUNT(*) FILTER (WHERE p.status = 'active') FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = 'u-tung'`),
    sugg: psql(`SELECT string_agg(s.status, ',' ORDER BY s.id) FROM suggestion s JOIN report r ON r.id = s.report_id WHERE r.user_id = 'u-tung'`),
    prof: psql(`SELECT COUNT(*) FROM profile_version WHERE user_id = 'u-tung'`),
  };
  check('Dữ liệu của Tùng trong CSDL không đổi sau các lần tấn công chéo', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));

  // User B writes their own data, then A does not see it
  const g = await reg.call('POST', '/goals', { output: 'Mục tiêu của người thử', deadline: '2026-12-01', priority: 'Cao' });
  check('Người mới thêm mục tiêu của mình → thấy 1 mục tiêu', g.status === 201 && g.json?.length === 1);
  const tungGoals = (await tung.call('GET', '/goals')).json;
  check('Tùng không thấy mục tiêu của người mới', Array.isArray(tungGoals) && !tungGoals.some((x) => x.output.includes('người thử')));

  /* ---- NFR-08: 8-hour session expiry (checked by unit test on the compiled code) ---- */
  section('NFR-08 · hạn phiên 8 giờ (đơn vị, hàm issueToken/verifyToken)');
  process.env.AUTH_SECRET = 'khoa-thu-nghiem-chi-dung-trong-test';
  const { AuthService, SESSION_MS } = await import('../dist/auth/auth.service.js');
  const svc = new AuthService({});
  const t0 = Date.parse('2026-11-05T08:00:00Z');
  const tok = svc.issueToken('u-tung', t0);
  check('SESSION_MS = 8 giờ', SESSION_MS === 8 * 3600 * 1000);
  check('Token còn hạn sau 7 giờ 59 phút', svc.verifyToken(tok, t0 + SESSION_MS - 60_000) === 'u-tung');
  check('Token hết hạn sau 8 giờ', svc.verifyToken(tok, t0 + SESSION_MS) === null);
  process.env.AUTH_SECRET = 'khoa-khac-hoan-toan-1234567890';
  check('Token ký bằng khoá khác bị từ chối', new AuthService({}).verifyToken(tok, t0 + 1000) === null);

  /* ---- Clean up test accounts (only the auth-test-*@example.test emails created by this script) ---- */
  psql(`DELETE FROM app_user WHERE email = '${NEW_EMAIL}'`);
  const left = psql(`SELECT COUNT(*) FROM app_user WHERE email = '${NEW_EMAIL}'`);
  check('Đã dọn tài khoản thử của lần chạy này', left === '0');

  out.push('', `Tổng: ${pass} đạt, ${fail} lỗi.`);
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (process.env.AUTH_LOG) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(process.env.AUTH_LOG, out.join('\n') + '\n', 'utf8');
    }
  });
