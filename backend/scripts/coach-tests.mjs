// Free hours, schedule across courses, make-up hours, spaced review, skills and "what to do today" (20/12).
// Run: node scripts/coach-tests.mjs   (needs backend :4000 started with DEMO_TODAY=2026-11-05 and PostgreSQL in Docker `persoai-postgres`)
// LLM=1 also lets Claude write two real weekly plans (a few cents). Writes docs/coach-tests.log.
// Registers one throwaway account (coach-test-*@example.test) and deletes it at the end. Other users' data is never touched.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const PASSWORD = 'matkhau-thu-123';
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

const ids = (sql) => psql(sql).split('\n').filter((x) => /^\d+$/.test(x)).map(Number);
const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

async function main() {
  out.push(`Coach tests — ${new Date().toISOString()} — ${API} — LLM=${process.env.LLM ?? 0}`);
  const a = client();
  const email = `coach-test-${STAMP}@example.test`;
  const reg = await a.call('POST', '/auth/register', { email, password: PASSWORD, displayName: 'Thử lịch', consent: true });
  const uid = reg.json?.user?.id;
  if (!uid) throw new Error('Không tạo được tài khoản thử; dừng.');
  try {
    await body(a, uid);
  } finally {
    psql(`DELETE FROM app_user WHERE email = '${email}'`);
    check('Đã xoá tài khoản thử và dữ liệu đi kèm', psql(`SELECT (SELECT COUNT(*) FROM free_slot WHERE user_id = '${uid}') + (SELECT COUNT(*) FROM review_card WHERE user_id = '${uid}') + (SELECT COUNT(*) FROM app_user WHERE id = '${uid}') + (SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uid}')`) === '0');
  }
  out.push('', `Tổng: ${pass}/${pass + fail} đạt`);
  writeFileSync(root('docs/coach-tests.log'), out.join('\n') + '\n');
  console.log(`Tổng: ${pass}/${pass + fail} đạt`);
  process.exitCode = fail ? 1 : 0;
}

async function body(a, uid) {
  section('Giờ rảnh');
  check('Chưa đăng nhập → 401', (await client().call('GET', '/availability')).status === 401 && (await client().call('GET', '/coach')).status === 401);
  const fields = { busy_slots: 'T6 18:00–20:00', weekly_budget_min: '240', rest_days: 'CN', session_length_min: '45' };
  const prof = await a.call('POST', '/profile', { fields: Object.entries(fields).map(([key, value]) => ({ key, value, source: 'Tự nhập' })) });
  check('Lưu hồ sơ; lịch sử phiên bản là dữ liệu thật', prof.status < 300 && prof.json.history?.length === 1 && prof.json.history[0].version === 1);
  const none = (await a.call('GET', '/availability')).json;
  check('Chưa chọn giờ → khung 07:00–22:30 trừ giờ bận và ngày nghỉ', none.slots.length === 0 && none.freeMinutes === 6 * 930 - 120, String(none.freeMinutes));
  check('Giờ rảnh sai → 400', (await a.call('PUT', '/availability', { slots: [{ weekday: 1, start: '20:00', end: '19:00' }] })).status === 400);
  const slots = [4, 5, 6].map((weekday) => ({ weekday, start: '18:00', end: '22:00' }));
  const put = await a.call('PUT', '/availability', { slots: [...slots, { weekday: 7, start: '08:00', end: '10:00' }] });
  check('Lưu giờ rảnh, đã trừ giờ bận T6 và ngày nghỉ CN', put.status === 200 && put.json.slots.length === 4 && put.json.freeMinutes === 240 + 120 + 240, JSON.stringify(put.json).slice(0, 160));

  // Two courses, each with a goal, an active roadmap and a milestone this week; course 1 has the closer deadline.
  const course = [];
  const goal = [];
  for (const [name, deadline] of [['Kinh tế thử lịch', '2026-11-15'], ['Triết học thử lịch', '2027-02-01']]) {
    const c = (await a.call('POST', '/courses', { name })).json.id;
    course.push(c);
    const g = ids(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${c}', 'Nắm chương 1', '${deadline}', 'medium') RETURNING id`)[0];
    goal.push(g);
    const r = ids(`INSERT INTO roadmap (goal_id, version, status, start_date, end_date) VALUES (${g}, 1, 'active', '2026-11-02', '${deadline}') RETURNING id`)[0];
    psql(`INSERT INTO milestone (roadmap_id, week_index, week_start, target_minutes, output, verify_method, topic) VALUES (${r}, 1, '2026-11-02', 120, 'Ghi chú chương 1', 'Tự giải thích lại', 'Chương 1')`);
  }
  const coach0 = (await a.call('GET', '/coach')).json;
  const share = (i) => coach0.courses.find((c) => c.id === course[i]).share;
  check('Chia quỹ giờ: môn sắp tới hạn được gấp đôi', share(0) === 160 && share(1) === 80, `${share(0)} / ${share(1)}`);
  check('Đã có giờ rảnh thì không nhắc chọn giờ', coach0.hasFreeSlots && !coach0.items.some((i) => i.kind === 'setup'));

  section('Kế hoạch của hai môn không trùng giờ');
  const planTasks = [];
  if (process.env.LLM === '1') {
    for (const i of [0, 1]) {
      const g = await a.call('POST', `/plan/generate?course=${course[i]}`);
      const tasks = (g.json?.days ?? []).flatMap((d) => d.tasks.map((t) => ({ ...t, iso: d.iso, course: i })));
      check(`Claude soạn kế hoạch môn ${i + 1}`, g.status === 200 && tasks.length > 0, `${g.status} ${g.json?.message ?? tasks.map((t) => `${t.iso} ${t.time} ${t.minutes}′`).join(' | ')}`);
      planTasks.push(...tasks);
      const ok = await a.call('POST', `/plan/${g.json?.plan?.id}/confirm`);
      check(`Xác nhận được kế hoạch môn ${i + 1}`, ok.status === 200, ok.json?.message ?? '');
    }
  } else {
    for (const i of [0, 1]) {
      const p = ids(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal[i]}, 1, 'active', '2026-11-02', 240) RETURNING id`)[0];
      const t = { iso: '2026-11-07', time: i ? '19:00' : '18:00', minutes: 45, course: i };
      psql(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion) VALUES (${p}, '${t.iso}', '${t.time}', 45, 'Buổi ${i}', 'x', 'y')`);
      planTasks.push(t);
    }
  }
  const free = { '2026-11-05': [[1080, 1320]], '2026-11-06': [[1200, 1320]], '2026-11-07': [[1080, 1320]] };
  check('Mọi nhiệm vụ nằm trong giờ rảnh', planTasks.every((t) => (free[t.iso] ?? []).some(([s, e]) => min(t.time) >= s && min(t.time) + t.minutes <= e)));
  check('Không có hai nhiệm vụ trùng giờ, kể cả khác môn', planTasks.every((x, i) => planTasks.every((y, j) => i === j || x.iso !== y.iso || min(x.time) + x.minutes <= min(y.time) || min(y.time) + y.minutes <= min(x.time))));
  const view = (await a.call('GET', `/plan/current?course=${course[1]}`)).json;
  check('Kế hoạch môn 2 hiện giờ của môn 1 là bận', view.days.some((d) => d.busy.some((b) => b.label.startsWith('Môn khác: Kinh tế thử lịch'))) && view.days[3].free?.length === 1 && view.days[0].free?.length === 0);

  section('Học bù có giờ cụ thể');
  const planId = ids(`SELECT id FROM plan WHERE goal_id = ${goal[0]} AND status = 'active'`)[0];
  const missed = ids(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${planId}, '2026-11-04', 30, 'Buổi lỡ', 'x', 'y') RETURNING id`)[0];
  const overdue = (await a.call('GET', '/coach')).json.items.find((i) => i.kind === 'overdue');
  check('Việc lỡ hiện trong "Nên làm hôm nay"', overdue?.title === 'Buổi lỡ', overdue?.reason);
  const miss = await a.call('POST', `/tasks/${missed}/miss`, { reason: 'busy' });
  const offers = miss.json?.slots ?? [];
  check('Các buổi gợi ý nằm trong giờ rảnh và chưa có việc', offers.length > 0 && offers.every((s) => (free[s.date] ?? []).some(([x, y]) => min(s.time) >= x && min(s.time) + 30 <= y) && planTasks.every((t) => t.iso !== s.date || min(t.time) + t.minutes <= min(s.time) || min(s.time) + 30 <= min(t.time))), offers.map((s) => s.label).join(' | '));
  if (offers.length) {
    const mk = await a.call('POST', `/tasks/${missed}/makeup`, { date: offers[0].date });
    check('Buổi bù được lưu kèm giờ', mk.status < 300 && psql(`SELECT to_char(start_time, 'HH24:MI') FROM task WHERE makeup_of = ${missed}`) === offers[0].time);
  }

  section('Đổi giờ rảnh rồi xếp lại, không mất tiến độ');
  const cur = () => JSON.parse(psql(`SELECT json_agg(json_build_object('date', t.date, 'time', to_char(t.start_time, 'HH24:MI'), 'minutes', t.minutes, 'title', t.title, 'status', t.status, 'logged', (SELECT COALESCE(SUM(l.minutes), 0) FROM study_log l WHERE l.task_id = t.id), 'makeup', (SELECT o.title FROM task o WHERE o.id = t.makeup_of AND o.plan_id = t.plan_id)) ORDER BY t.id) FROM task t JOIN plan p ON p.id = t.plan_id WHERE p.goal_id = ${goal[0]} AND p.status = 'active'`));
  const old = cur();
  psql(`UPDATE plan SET budget_minutes = 400 WHERE id = ${planId}`); // room for the two tasks this test adds by hand
  const doneId = ids(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion) VALUES (${planId}, '2026-11-03', '19:00', 25, 'Buổi đã học', 'x', 'y') RETURNING id`)[0];
  check('Ghi nhật ký buổi đã học', (await a.call('POST', '/logs', { taskId: doneId, status: 'Xong', minutes: 25 })).status < 300);
  await a.call('PUT', '/availability', { slots: [5, 6].map((weekday) => ({ weekday, start: '08:00', end: '11:00' })) });
  const re = await a.call('POST', `/plan/reschedule?course=${course[0]}`);
  check('Xếp lại tạo bản nháp, chưa áp dụng', re.status === 200 && re.json.plan.status === 'Bản nháp' && re.json.moved > 0 && cur().length === old.length + 1, `${re.status} ${re.json?.message ?? `chuyển ${re.json?.moved}`}`);
  const conf = await a.call('POST', `/plan/${re.json?.plan?.id}/confirm`);
  const now2 = cur();
  check('Xác nhận được bản xếp lại', conf.status === 200, conf.json?.message ?? '');
  const open = now2.filter((t) => t.status === 'planned' && t.date >= '2026-11-05');
  check('Nhiệm vụ sắp tới nằm trong giờ rảnh mới', open.length > 0 && open.every((t) => ['2026-11-06', '2026-11-07'].includes(t.date) && t.time >= '08:00' && min(t.time) + t.minutes <= 11 * 60), open.map((t) => `${t.date} ${t.time}`).join(' | '));
  const kept = now2.find((t) => t.title === 'Buổi đã học');
  check('Buổi đã xong giữ trạng thái và số phút đã ghi', kept?.status === 'done' && kept.logged === 25 && kept.date === '2026-11-03', JSON.stringify(kept));
  check('Buổi lỡ giữ trạng thái; buổi bù vẫn gắn với buổi lỡ', now2.find((t) => t.title === 'Buổi lỡ')?.status === 'skipped' && now2.some((t) => t.makeup === 'Buổi lỡ'));
  check('Xếp lại lần nữa khi đã đúng giờ → 400', (await a.call('POST', `/plan/reschedule?course=${course[0]}`)).status === 400);

  section('Ôn lại câu sai theo ngày và theo kỹ năng');
  const item = (c, skill, n) => ids(`INSERT INTO quiz_item (user_id, course_id, origin, stem, options, key, why_wrong, skill) VALUES ('${uid}', '${c}', 'generated', 'Câu ${n}', '["a","b","c","d"]', 0, '["x","y","z"]', '${skill}') RETURNING id`)[0];
  const q = [item(course[0], 'apply', 1), item(course[0], 'remember', 2), item(course[1], 'apply', 3)];
  const answer = (id, choice) => ({ itemId: id, choice });
  const first = await a.call('POST', '/study/finish', { course: 'all', answers: [answer(q[0], 1), answer(q[1], 0), answer(q[2], 2)] });
  check('Nộp một bài gồm câu của nhiều môn', first.status === 200 && first.json.wrong === 2, JSON.stringify(first.json)?.slice(0, 160));
  const card = (id) => psql(`SELECT step || ' ' || due_on || ' ' || lapses || ' ' || done FROM review_card WHERE user_id = '${uid}' AND item_id = ${id}`);
  check('Câu sai hẹn ngày mai; câu đúng không vào lịch ôn', card(q[0]) === '0 2026-11-06 1 false' && card(q[1]) === '', card(q[0]));
  check('Chưa đến hạn thì chưa hỏi', (await a.call('GET', '/study/redo?course=all')).json.items.length === 0);
  // Move the answers into the past instead of moving the clock.
  const past = (days) => psql(`UPDATE review_card SET due_on = due_on - ${days} WHERE user_id = '${uid}'; UPDATE quiz_check SET day = day - ${days} WHERE user_id = '${uid}'; UPDATE retest_item SET created_at = created_at - interval '${days} day' WHERE user_id = '${uid}'; UPDATE quiz_attempt x SET created_at = x.created_at - interval '${days} day' FROM quiz_session s WHERE s.id = x.session_id AND s.user_id = '${uid}'; UPDATE quiz_session SET started_at = started_at - interval '${days} day', finished_at = finished_at - interval '${days} day' WHERE user_id = '${uid}'`);
  past(1);
  const all = (await a.call('GET', '/study/redo?course=all')).json.items;
  check('Đến hạn: gom câu của mọi môn vào một lượt', all.length === 2, all.map((i) => i.id).join());
  check('Chọn một môn thì chỉ có câu của môn đó', (await a.call('GET', `/study/redo?course=${course[1]}`)).json.items.map((i) => i.id).join() === String(q[2]));
  const doc = ids(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${uid}', '${course[0]}', 'thu.txt', 'course', 'indexed') RETURNING id`)[0];
  const block = await a.call('POST', '/study/quiz', { course: course[0], documentIds: [doc], count: 5 });
  check('Còn câu đến hạn → chưa tạo được câu mới (409)', block.status === 409, block.json?.message);
  check('Kỹ năng lạ → 400', (await a.call('POST', '/study/quiz', { course: course[0], documentIds: [doc], skill: 'toString' })).status === 400);
  const due = (await a.call('GET', '/coach')).json.items.find((i) => i.kind === 'review');
  check('"Nên làm hôm nay" có lượt ôn 2 câu', due?.title.includes('2 câu'), due?.reason);
  check('Chuông báo có câu đến hạn', (await a.call('GET', '/notifications')).json.items.some((n) => n.kind === 'review'));
  await a.call('POST', '/study/finish', { course: 'all', answers: [answer(q[0], 0), answer(q[2], 1)] });
  check('Đúng → hẹn sau 3 ngày; sai lại → về ngày mai', card(q[0]) === '1 2026-11-08 1 false' && card(q[2]) === '0 2026-11-06 2 false', `${card(q[0])} | ${card(q[2])}`);
  for (const [gap, want] of [[3, '2 2026-11-12 1 false'], [7, '3 2026-11-21 1 false'], [16, 'true']]) {
    past(gap);
    const r = await a.call('POST', '/study/finish', { course: 'all', answers: [answer(q[0], 0)] });
    check(`Đúng ở mốc ${gap} ngày`, r.status === 200 && card(q[0]).endsWith(want), card(q[0]));
  }
  check('Xong 4 lượt thì thôi hỏi', !(await a.call('GET', '/study/redo?course=all')).json.items.some((i) => Number(i.id) === q[0]));
  const c1 = (await a.call('GET', '/coach')).json;
  const apply = c1.skills.find((s) => s.skill === 'apply');
  const fromDb = psql(`SELECT COUNT(*) FILTER (WHERE a.correct) || '/' || COUNT(*) FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id JOIN quiz_item i ON i.id = a.item_id WHERE s.user_id = '${uid}' AND i.skill = 'apply' AND (a.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN '2026-10-09' AND '2026-11-05'`);
  check('Số đúng/tổng theo kỹ năng khớp dữ liệu, đủ 4 kỹ năng', c1.skills.length === 4 && `${apply.correct}/${apply.total}` === fromDb, fromDb);
  const ov = (await a.call('GET', `/study/overview?course=${course[1]}`)).json;
  check('Kỹ năng trong một môn chỉ tính câu của môn đó', ov.insights.skills.find((s) => s.skill === 'apply').total === 2 && ov.insights.skills.find((s) => s.skill === 'remember').total === 0);
  await a.call('POST', '/study/flag', { itemId: q[2] });
  check('Báo lỗi câu hỏi → rời lịch ôn', card(q[2]) === '');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
