// Accepting a weekly-report suggestion (RPT-03): it must change the right task, in the plan of the report's own course.
// Run: node backend/scripts/suggestion-tests.mjs   (needs backend :4000 started with DEMO_TODAY=2026-11-05 and PostgreSQL in Docker `persoai-postgres`)
// No LLM call: reports and suggestions are inserted with SQL. Creates one throwaway account and deletes only that one.
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://localhost:4000';
const EMAIL = `suggestion-test-${Date.now()}@example.test`;
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
}
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', 'persoai', '-qAt', '-c', sql], { encoding: 'utf8' }).trim();
const id = (sql) => Number(psql(sql).split('\n')[0]);

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${API}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('persoai_session='));
  if (set) cookie = set.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
}

try {
  const uid = (await call('POST', '/auth/register', { email: EMAIL, password: 'matkhau-thu-123', displayName: 'Thử gợi ý', consent: true })).json.user.id;
  const other = (await call('POST', '/courses', { name: 'Kinh tế thử gợi ý' })).json.id;
  const makePlan = (course) => {
    const goal = id(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${course}', 'Thử', '2026-12-31', 'high') RETURNING id`);
    return { course, goal, plan: id(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '2026-11-02', 300) RETURNING id`) };
  };
  const addTask = (p, title) => id(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${p.plan}, '2026-11-06', 30, '${title}', 'x', 'x') RETURNING id`);
  const suggest = (p, change, base = p.plan) => {
    const report = id(`INSERT INTO report (user_id, course_id, period_start, period_end, plan_id, snapshot, narrative, version)
      SELECT '${uid}', '${p.course}', '2026-10-26', '2026-11-01', ${p.plan}, '{}', 'x', COUNT(*) + 1 FROM report WHERE user_id = '${uid}' AND course_id = '${p.course}' RETURNING id`);
    return id(`INSERT INTO suggestion (report_id, title, reason, evidence_ids, diff, target, base_version_id)
      VALUES (${report}, 's', 'r', '{minutes}', '${JSON.stringify({ from: 'a', to: 'b', change })}', 'plan', ${base}) RETURNING id`);
  };
  const accept = (s) => call('POST', `/suggestions/${s}/decision`, { decision: 'accepted' });
  const minutes = (p, status) => psql(`SELECT string_agg(t.title || '=' || t.minutes, ',' ORDER BY t.title) FROM task t JOIN plan x ON x.id = t.plan_id WHERE x.goal_id = ${p.goal} AND x.status = '${status}'`);

  const a = makePlan('csdl');
  const b = makePlan(other);
  const target = addTask(a, 'A1');
  addTask(a, 'A2');
  const taskB = addTask(b, 'B1');
  // An updated row moves to the end of the table, so the copies are not created in the order of the original ids.
  psql(`UPDATE task SET status = 'in_progress' WHERE id = ${target}`);

  const ra = await accept(suggest(a, { taskId: target, minutes: 77 }));
  check('Hai nhiệm vụ cùng ngày: gợi ý đổi đúng nhiệm vụ được nêu', ra.json?.status === 'accepted' && minutes(a, 'draft') === 'A1=77,A2=30', `${JSON.stringify(ra.json)} ${minutes(a, 'draft')}`);
  check('Kế hoạch đang áp dụng không đổi', minutes(a, 'active') === 'A1=30,A2=30', minutes(a, 'active'));
  const rb = await accept(suggest(b, { taskId: taskB, minutes: 55 }));
  check('Hai môn cùng tuần: gợi ý của môn kia cũng áp dụng được, vào đúng kế hoạch môn đó', rb.json?.status === 'accepted' && minutes(b, 'draft') === 'B1=55', `${JSON.stringify(rb.json)} ${minutes(b, 'draft')}`);
  check('Bản nháp của môn đầu không bị ảnh hưởng', minutes(a, 'draft') === 'A1=77,A2=30', minutes(a, 'draft'));
  const added = await accept(suggest(b, { taskId: null, title: 'B2', minutes: 20, date: '2026-11-07' }));
  check('Gợi ý thứ hai cộng vào bản nháp của gợi ý thứ nhất, không làm mất thay đổi trước', added.json?.status === 'accepted' && minutes(b, 'draft') === 'B1=55,B2=20', minutes(b, 'draft'));
  const again = await accept(suggest(b, { taskId: taskB, minutes: 40 }));
  check('Gợi ý thứ ba sửa đúng nhiệm vụ đã nằm trong bản nháp', again.json?.status === 'accepted' && minutes(b, 'draft') === 'B1=40,B2=20', `${JSON.stringify(again.json)} ${minutes(b, 'draft')}`);

  psql(`INSERT INTO busy_slot (user_id, weekday, label, all_day) VALUES ('${uid}', 6, 'Đi làm', true)`);
  const kept = minutes(b, 'draft');
  const status = (s) => psql(`SELECT status FROM suggestion WHERE id = ${s}`);
  for (const [name, change] of [
    ['dời sang ngày đã qua', { taskId: taskB, date: '2026-11-04' }],
    ['dời sang ngày bận cả ngày', { taskId: taskB, date: '2026-11-07' }],
    ['thêm nhiệm vụ vượt quỹ giờ tuần', { taskId: null, title: 'B3', minutes: 90, date: '2026-11-08' }],
  ]) {
    const extra = name.includes('vượt') ? [1, 2, 3].map(() => change) : [change];
    let last;
    for (const c of extra) {
      const s = suggest(b, c);
      last = { res: await accept(s), s };
      if (last.res.status === 400) break;
    }
    check(`Từ chối gợi ý ${name}, gợi ý vẫn chờ`, last.res.status === 400 && status(last.s) === 'pending', `${last.res.status} ${JSON.stringify(last.res.json)}`);
    if (!name.includes('vượt')) check('…bản nháp giữ nguyên', minutes(b, 'draft') === kept, minutes(b, 'draft'));
  }
  psql(`DELETE FROM task WHERE copied_from IS NOT NULL AND plan_id IN (SELECT id FROM plan WHERE goal_id = ${b.goal} AND status = 'draft')`);
  const fresh = await accept(suggest(b, { taskId: taskB, minutes: 35 }));
  check('Bản nháp soạn mới không còn nhiệm vụ đó → báo rõ, không bỏ bản nháp', fresh.status === 400 && fresh.json.message.includes('bản nháp'), JSON.stringify(fresh.json));
  const old = await accept(suggest(b, { taskId: taskB, minutes: 60 }, a.plan));
  check('Gợi ý viết cho kế hoạch khác → hết hạn', old.json?.status === 'expired', JSON.stringify(old.json));
} catch (e) {
  check('Chạy hết kịch bản', false, e.stack);
} finally {
  psql(`DELETE FROM app_user WHERE email = '${EMAIL}'`);
  check('Đã xoá tài khoản thử', psql(`SELECT COUNT(*) FROM app_user WHERE email = '${EMAIL}'`) === '0');
}
console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
process.exitCode = fail ? 1 : 0;
