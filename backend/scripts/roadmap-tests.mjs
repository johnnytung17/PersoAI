// Roadmap API tests (DIR-01..04, RMP-01..04) against a running backend.
// Rule under test: no roadmap exists until a direction is chosen, an infeasible direction cannot be drafted,
// a draft that still breaks a blocking rule cannot be confirmed, and one student cannot touch another's roadmap.
// Run: node backend/scripts/roadmap-tests.mjs   (needs backend :4000 and PostgreSQL in Docker `persoai-postgres`)
// No LLM call by default: directions and drafts are inserted with SQL. Set LLM=1 to also run one real
// directions → draft → confirm round (costs a few cents of Claude Haiku).
// Writes docs/roadmap-tests.log. Registers two throwaway accounts (roadmap-test-*@example.test) and deletes them
// at the end (goal, profile, document rows, direction sessions, roadmaps and validation runs go with them).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const PASSWORD = 'matkhau-thu-123';
const EMAIL_A = `roadmap-test-${STAMP}-a@example.test`;
const EMAIL_B = `roadmap-test-${STAMP}-b@example.test`;
const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

let pass = 0;
let fail = 0;
const out = [];
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`;
  out.push(line);
  if (!ok) console.log(line);
}
function section(t) {
  out.push('', `## ${t}`);
  console.log(`## ${t}`);
}
function psql(sql) {
  return execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', 'persoai', '-At', '-c', sql], { encoding: 'utf8' }).trim();
}
const one = (sql) => psql(sql).split('\n')[0];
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
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON */
      }
      return { status: res.status, json };
    },
  };
}
const msg = (r) => String(r.json?.message ?? '');

const FULL_PROFILE = {
  study_year_major: 'Năm 3 CNTT',
  strengths: 'SQL cơ bản',
  weaknesses: 'Chuẩn hoá',
  learning_style: 'Làm bài tập',
  preferred_times: 'Tối',
  session_length_min: '45',
  weekly_budget_min: '120',
};
const RULES_OK = JSON.stringify([{ id: 'R1', ok: true }]);
const RULES_BAD = JSON.stringify([{ id: 'R2', ok: false, message: 'Vượt quỹ giờ' }]);

function addProfile(uid, data) {
  const v = Number(one(`SELECT COALESCE(MAX(version), 0) + 1 FROM profile_version WHERE user_id = '${uid}'`));
  const json = JSON.stringify(data).replace(/'/g, "''");
  psql(`INSERT INTO profile_version (user_id, version, data, origins, confirmed_at) VALUES ('${uid}', ${v}, '${json}', '{}', now())`);
}
function addDraft(goalId, sessionId, index, passed) {
  const v = Number(one(`SELECT COALESCE(MAX(version), 0) + 1 FROM roadmap WHERE goal_id = ${goalId}`));
  const id = one(
    `INSERT INTO roadmap (goal_id, direction_id, version, status, start_date, end_date, direction_index)
     VALUES (${goalId}, ${sessionId}, ${v}, 'draft', '2026-11-02', '2026-11-15', ${index}) RETURNING id`,
  );
  psql(`INSERT INTO milestone (roadmap_id, week_index, week_start, target_minutes, output, verify_method) VALUES (${id}, 1, '2026-11-02', 100, 'Thử', 'Quiz'), (${id}, 2, '2026-11-09', 100, 'Thử 2', 'Quiz')`);
  const uid = one(`SELECT user_id FROM goal WHERE id = ${goalId}`);
  psql(`INSERT INTO plan_validation_run (user_id, roadmap_id, draft_kind, attempt, results, passed) VALUES ('${uid}', ${id}, 'roadmap', 0, '${passed ? RULES_OK : RULES_BAD}', ${passed})`);
  return Number(id);
}

async function body(a, b, uidA, uidB) {
  section('Điều kiện trước khi đề xuất hướng học');
  const anon = await client().call('GET', '/roadmap/current');
  check('Chưa đăng nhập → 401', anon.status === 401, `status ${anon.status}`);
  const noGoal = await a.call('GET', '/roadmap/current');
  check('Chưa có mục tiêu → current trả goal null', noGoal.status === 200 && noGoal.json?.goal === null);
  const d0 = await a.call('POST', '/roadmap/directions');
  check('Chưa có mục tiêu → không đề xuất hướng (400)', d0.status === 400 && /mục tiêu/i.test(msg(d0)), msg(d0));

  const goalA = Number(one(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uidA}', 'csdl', 'Qua môn CSDL', '2026-12-31', 'high') RETURNING id`));
  const d1 = await a.call('POST', '/roadmap/directions');
  check('Chưa có hồ sơ → 400', d1.status === 400 && /khảo sát/i.test(msg(d1)), msg(d1));

  addProfile(uidA, { ...FULL_PROFILE, weaknesses: null, strengths: null, weekly_budget_min: null });
  const d2 = await a.call('POST', '/roadmap/directions');
  // Since 19/12 the built-in course comes with its own documents, so a student without uploads is no longer blocked here.
  check('CSDL có tài liệu có sẵn → chưa tải gì vẫn không bị chặn', d2.status === 200, `status ${d2.status} ${msg(d2) ?? ''}`);

  psql(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${uidA}', 'csdl', 'test.pdf', 'course', 'indexed')`);

  section('DIR-01: hỏi làm rõ ≤ 3 câu, chỉ phần hồ sơ còn thiếu');
  const q = await a.call('POST', '/roadmap/directions');
  const keys = (q.json?.questions ?? []).map((x) => x.key).sort().join(',');
  check('Hồ sơ thiếu 3 trường → trả 3 câu hỏi, chưa gọi AI, chưa lưu phiên', q.status === 200 && q.json?.sessionId === null && keys === 'strengths,weaknesses,weekly_budget_min', `keys=${keys}`);
  check('Câu hỏi làm rõ không tạo phiên đề xuất', one(`SELECT COUNT(*) FROM direction_session WHERE goal_id = ${goalA}`) === '0');
  const q2 = await a.call('POST', '/roadmap/directions', { answers: { weekly_budget_min: '120' } });
  check('Trả lời thiếu → vẫn hỏi, không gọi AI', q2.status === 200 && q2.json?.sessionId === null && q2.json?.questions?.length === 3);

  addProfile(uidA, FULL_PROFILE);

  section('Chưa chọn hướng thì không có lộ trình');
  const c0 = await a.call('GET', '/roadmap/current');
  check('Có mục tiêu + hồ sơ + tài liệu nhưng chưa có hướng → không có lộ trình', c0.status === 200 && c0.json?.goal?.id === goalA && c0.json?.directions === null && c0.json?.active === null && c0.json?.draft === null);
  const noSel = await a.call('POST', '/roadmap/draft', {});
  check('Soạn lộ trình không kèm hướng → 400', noSel.status === 400 && /hướng/i.test(msg(noSel)), msg(noSel));
  check('Không có bản lộ trình nào được tạo', one(`SELECT COUNT(*) FROM roadmap WHERE goal_id = ${goalA}`) === '0');

  section('DIR-03: cờ khả thi theo quỹ giờ (quỹ 120 phút/tuần)');
  const options = JSON.stringify([
    { name: 'Ôn trọng tâm', focus: 'SQL + chuẩn hoá', prereq: 'Không cần', perWeek: 120, why: 'Vừa quỹ giờ', risk: '—' },
    { name: 'Học sâu', focus: 'Toàn bộ môn', prereq: 'Không cần', perWeek: 360, why: 'Đủ rộng', risk: 'Quá tải' },
  ]);
  const sesA = Number(one(`INSERT INTO direction_session (goal_id, options) VALUES (${goalA}, '${options}') RETURNING id`));
  const c1 = await a.call('GET', '/roadmap/current');
  const items = c1.json?.directions?.items ?? [];
  check('Hướng 120 phút → khả thi', items[0]?.feasible === true);
  check('Hướng 360 phút (6 giờ) → gắn nhãn không khả thi', items[1]?.feasible === false);
  check('Chỉ có hướng, chưa có lộ trình', c1.json?.active === null && c1.json?.draft === null);

  section('RMP-01: chỉ soạn lộ trình cho hướng hợp lệ và khả thi');
  const infeasible = await a.call('POST', '/roadmap/draft', { sessionId: sesA, index: 1 });
  check('Chọn hướng vượt quỹ giờ → 400, không gọi AI', infeasible.status === 400 && /vượt quỹ giờ/.test(msg(infeasible)), msg(infeasible));
  const badIdx = await a.call('POST', '/roadmap/draft', { sessionId: sesA, index: 5 });
  check('Chỉ số hướng không tồn tại → 400', badIdx.status === 400, msg(badIdx));
  check('Vẫn chưa có bản lộ trình nào', one(`SELECT COUNT(*) FROM roadmap WHERE goal_id = ${goalA}`) === '0');

  section('Phân quyền giữa hai tài khoản');
  const goalB = Number(one(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uidB}', 'csdl', 'Của B', '2026-12-31', 'high') RETURNING id`));
  const sesB = Number(one(`INSERT INTO direction_session (goal_id, options) VALUES (${goalB}, '${options}') RETURNING id`));
  const foreignSes = await a.call('POST', '/roadmap/draft', { sessionId: sesB, index: 0 });
  check('A dùng phiên hướng học của B → 404', foreignSes.status === 404, `status ${foreignSes.status}`);
  const draftB = addDraft(goalB, sesB, 0, true);
  const foreignConfirm = await a.call('POST', `/roadmap/${draftB}/confirm`);
  check('A xác nhận lộ trình của B → 404, B vẫn là bản nháp', foreignConfirm.status === 404 && one(`SELECT status FROM roadmap WHERE id = ${draftB}`) === 'draft');
  const foreignDiscard = await a.call('POST', `/roadmap/${draftB}/discard`);
  check('A bỏ lộ trình của B → 404', foreignDiscard.status === 404);

  section('RMP-03/04: không xác nhận bản nháp còn vi phạm quy tắc chặn');
  const bad = addDraft(goalA, sesA, 0, false);
  const cBad = await a.call('POST', `/roadmap/${bad}/confirm`);
  check('Bản nháp có lần kiểm cuối không đạt → 400', cBad.status === 400 && /vi phạm/.test(msg(cBad)), msg(cBad));
  check('Bản nháp vẫn là nháp, hướng chưa được ghi là đã chọn', one(`SELECT status FROM roadmap WHERE id = ${bad}`) === 'draft' && one(`SELECT COALESCE(chosen_index::text, 'null') FROM direction_session WHERE id = ${sesA}`) === 'null');
  const c2 = await a.call('GET', '/roadmap/current');
  check('Chưa xác nhận → chưa có lộ trình đang dùng', c2.json?.active === null && c2.json?.draft?.id === bad);
  const disc = await a.call('POST', `/roadmap/${bad}/discard`);
  check('Bỏ bản nháp → discarded', disc.status === 200 && one(`SELECT status FROM roadmap WHERE id = ${bad}`) === 'discarded');
  const discAgain = await a.call('POST', `/roadmap/${bad}/discard`);
  check('Bỏ lần nữa bản đã bỏ → 400', discAgain.status === 400);

  section('Xác nhận bản nháp đạt quy tắc');
  const good = addDraft(goalA, sesA, 0, true);
  const cGood = await a.call('POST', `/roadmap/${good}/confirm`);
  check('Xác nhận → 200, lộ trình thành active', cGood.status === 200 && cGood.json?.active?.id === good && one(`SELECT status FROM roadmap WHERE id = ${good}`) === 'active');
  check('Hướng đã chọn được ghi vào phiên (chosen_index = 0)', one(`SELECT chosen_index FROM direction_session WHERE id = ${sesA}`) === '0');
  const cAgain = await a.call('POST', `/roadmap/${good}/confirm`);
  check('Xác nhận lại bản đang dùng → 400', cAgain.status === 400);
  const good2 = addDraft(goalA, sesA, 0, true);
  const cNext = await a.call('POST', `/roadmap/${good2}/confirm`);
  check('Xác nhận phiên bản mới → bản cũ thành superseded, chỉ 1 active', cNext.status === 200 && one(`SELECT status FROM roadmap WHERE id = ${good}`) === 'superseded' && one(`SELECT COUNT(*) FROM roadmap WHERE goal_id = ${goalA} AND status = 'active'`) === '1');
  const noRun = Number(one(`INSERT INTO roadmap (goal_id, direction_id, version, status, start_date, end_date, direction_index) VALUES (${goalA}, ${sesA}, 99, 'draft', '2026-11-02', '2026-11-08', 0) RETURNING id`));
  const cNoRun = await a.call('POST', `/roadmap/${noRun}/confirm`);
  check('Bản nháp chưa từng được kiểm quy tắc → không xác nhận được (400)', cNoRun.status === 400);

  section('Ngày thi (hạn chót) không được lập việc: tuần cuối dừng ở ngày trước đó');
  const rangeOf = async () => {
    const cur = await a.call('GET', '/roadmap/current');
    return (cur.json?.active?.milestones ?? []).map((m) => m.range);
  };
  const full = await rangeOf();
  check('Hạn chót sau cả hai tuần → tuần nào cũng đủ 7 ngày', full[0] === '02/11 – 08/11' && full[1] === '09/11 – 15/11', JSON.stringify(full));
  psql(`UPDATE goal SET deadline = '2026-11-11' WHERE id = ${goalA}`); // Wednesday of week 2
  const cut = await rangeOf();
  check('Thi 11/11 → tuần 2 chỉ hiện đến 10/11, không hiện ngày thi', cut[0] === '02/11 – 08/11' && cut[1] === '09/11 – 10/11', JSON.stringify(cut));
  psql(`UPDATE goal SET deadline = '2026-11-15' WHERE id = ${goalA}`); // Sunday
  const sun = await rangeOf();
  check('Thi Chủ nhật 15/11 → tuần 2 dừng ở thứ Bảy 14/11', sun[1] === '09/11 – 14/11', JSON.stringify(sun));
  psql(`UPDATE goal SET deadline = '2026-11-16' WHERE id = ${goalA}`); // Monday after: week 2 is complete
  const mon = await rangeOf();
  check('Thi thứ Hai 16/11 → tuần 2 vẫn đủ 7 ngày', mon[1] === '09/11 – 15/11', JSON.stringify(mon));
  psql(`UPDATE goal SET deadline = '2026-12-31' WHERE id = ${goalA}`);

  if (process.env.LLM === '1') {
    section('Một vòng thật với AI (LLM=1)');
    psql(`UPDATE roadmap SET status = 'discarded' WHERE goal_id = ${goalA} AND status = 'draft'`);
    const dir = await a.call('POST', '/roadmap/directions');
    const n = dir.json?.directions?.length ?? 0;
    check('AI đề xuất 2–3 hướng, có cờ khả thi', dir.status === 200 && Number.isInteger(dir.json?.sessionId) && n >= 2 && n <= 3 && dir.json.directions.every((d) => typeof d.feasible === 'boolean'), `status ${dir.status}, ${n} hướng`);
    const pick = (dir.json?.directions ?? []).findIndex((d) => d.feasible);
    if (pick >= 0) {
      const dr = await a.call('POST', '/roadmap/draft', { sessionId: dir.json.sessionId, index: pick });
      const runs = Number(one(`SELECT COUNT(*) FROM plan_validation_run WHERE roadmap_id = ${Number(dr.json?.draft?.id) || 0}`));
      check('Soạn lộ trình → có bản nháp, 1–3 lần kiểm quy tắc được lưu', dr.status === 200 && !!dr.json?.draft && runs >= 1 && runs <= 3, `status ${dr.status}, ${runs} lần kiểm`);
    } else {
      check('AI có ít nhất 1 hướng khả thi', false);
    }
  }
}

async function main() {
  out.push(`Roadmap API tests — ${new Date().toISOString()} — ${API}${process.env.LLM === '1' ? ' — LLM=1' : ''}`);
  const a = client();
  const b = client();
  const ra = await a.call('POST', '/auth/register', { email: EMAIL_A, password: PASSWORD, displayName: 'Thử A', consent: true });
  const rb = await b.call('POST', '/auth/register', { email: EMAIL_B, password: PASSWORD, displayName: 'Thử B', consent: true });
  check('Tạo 2 tài khoản thử', ra.status === 201 && rb.status === 201);
  const uidA = ra.json?.user?.id;
  const uidB = rb.json?.user?.id;
  if (!uidA || !uidB) throw new Error('Không tạo được tài khoản thử; dừng.');
  try {
    await body(a, b, uidA, uidB);
  } finally {
    // Deleting the user directly also checks that roadmap/plan.profile_version_id no longer blocks it (ON DELETE SET NULL).
    psql(`DELETE FROM app_user WHERE email LIKE 'roadmap-test-${STAMP}-%@example.test'`);
    check(
      'Đã xoá 2 tài khoản thử và dữ liệu đi kèm',
      psql(`SELECT COUNT(*) FROM app_user WHERE email LIKE 'roadmap-test-${STAMP}-%@example.test'`) === '0' &&
        psql(`SELECT COUNT(*) FROM goal WHERE user_id IN ('${uidA}', '${uidB}')`) === '0' &&
        psql(`SELECT COUNT(*) FROM document WHERE owner_id IN ('${uidA}', '${uidB}')`) === '0',
    );
  }
  out.push('', `Tổng: ${pass} đạt, ${fail} lỗi.`);
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}

main()
  .catch((e) => {
    out.push(`LỖI: ${e.message}`);
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => writeFileSync(root('docs/roadmap-tests.log'), out.join('\n') + '\n', 'utf8'));
