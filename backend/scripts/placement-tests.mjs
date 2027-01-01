// Placing uploaded questions in the student's documents, and an end-of-session quiz that follows the lesson of the day.
// Run: API=http://localhost:4100 DB=persoai_place_test node scripts/placement-tests.mjs
//   needs the backend, ai-service (retrieval; the documents of the base course) and PostgreSQL in Docker `persoai-postgres`.
//   The first run asks Claude once per document to split it into topics (a few cents, then cached for the account).
// It registers one throwaway account (place-test-*@example.test) and deletes it (and everything it owns) at the end.
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://localhost:4000';
const DB = process.env.DB || 'persoai';
const STAMP = Date.now();
const PASSWORD = 'matkhau-thu-123';
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', DB, '-At', '-c', sql], { encoding: 'utf8' }).trim();
const first = (sql) => psql(sql).split('\n')[0];

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${API}/api${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: res.status, json };
}

const q = (stem, options, key = 'A') => ({ stem, options, key });
const BANK = [
  // SQL SELECT (chapter 4)
  q('Câu lệnh SQL nào dùng để truy vấn và lấy dữ liệu từ một bảng?', ['SELECT', 'INSERT', 'DELETE', 'CREATE']),
  q('Mệnh đề nào của câu lệnh SELECT dùng để lọc các dòng theo điều kiện?', ['WHERE', 'ORDER BY', 'GROUP BY', 'LIMIT']),
  q('Mệnh đề ORDER BY trong câu lệnh SELECT dùng để làm gì?', ['Sắp xếp kết quả truy vấn', 'Lọc dòng dữ liệu', 'Nhóm các dòng', 'Xóa dòng']),
  q('Trong câu lệnh SELECT, từ khóa DISTINCT có tác dụng gì?', ['Loại bỏ các dòng trùng lặp trong kết quả', 'Sắp xếp kết quả', 'Đếm số dòng', 'Nối hai bảng']),
  q('Hàm gộp COUNT(*) trong SQL trả về giá trị nào?', ['Số dòng của kết quả truy vấn', 'Tổng các giá trị', 'Giá trị lớn nhất', 'Giá trị trung bình']),
  // normalization (chapter 3)
  q('Một lược đồ quan hệ đạt dạng chuẩn 3NF khi không còn loại phụ thuộc nào sau đây?', ['Phụ thuộc bắc cầu vào khóa chính', 'Phụ thuộc hàm đầy đủ', 'Khóa ngoại', 'Khóa chính']),
  q('Chuẩn hóa lược đồ quan hệ nhằm mục đích chính nào sau đây?', ['Giảm dư thừa dữ liệu và dị thường khi cập nhật', 'Tăng tốc độ mạng', 'Mã hóa dữ liệu', 'Sao lưu dữ liệu']),
  q('Phụ thuộc hàm X → Y có nghĩa là gì trong lý thuyết thiết kế cơ sở dữ liệu?', ['Giá trị của X xác định duy nhất giá trị của Y', 'Y xác định X', 'X và Y luôn bằng nhau', 'X là khóa ngoại của Y']),
  // relational model (chapter 2)
  q('Khóa chính của một quan hệ phải thỏa mãn tính chất nào sau đây?', ['Giá trị duy nhất và không NULL', 'Cho phép trùng lặp', 'Luôn là chuỗi ký tự', 'Có thể để trống']),
  // off topic
  q('Thủ đô của nước Pháp là thành phố nào trong các thành phố sau đây?', ['Paris', 'Lyon', 'Marseille', 'Nice']),
];

// The first answer may come before the topic of the task is found (`searching`); the screen then asks again, and so does this.
async function session(task, max = 120) {
  for (let i = 0; ; i++) {
    const r = await call('GET', `/quiz/session?task=${task}`);
    if (!r.json?.searching || i >= max) return r;
    await new Promise((d) => setTimeout(d, 1000));
  }
}
async function waitPlaced(max = 240) {
  for (let i = 0; i < max; i++) {
    const o = await call('GET', '/study/overview?course=csdl');
    const p = o.json?.placement;
    if (p && p.pending === 0 && !p.running) return p;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return (await call('GET', '/study/overview?course=csdl')).json?.placement;
}

async function main() {
  const email = `place-test-${STAMP}@example.test`;
  const reg = await call('POST', '/auth/register', { email, password: PASSWORD, displayName: 'Thử', consent: true });
  if (reg.status >= 300) throw new Error(`register ${reg.status}`);
  const uid = first(`SELECT id FROM app_user WHERE email = '${email}'`);
  try {
    const goal = first(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', 'csdl', 'Thử', '2026-12-31', 'high') RETURNING id`);
    const plan = first(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '2026-11-02', 600) RETURNING id`);
    const task = (date, minutes, title, output, material, status = 'planned') =>
      Number(first(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion, material, status) VALUES (${plan}, '${date}', ${minutes}, '${title}', '${output}', 'y', ${material ? `'${material}'` : 'NULL'}, '${status}') RETURNING id`));
    const earlier = task('2026-11-03', 60, 'Chuẩn hóa lược đồ quan hệ đến dạng chuẩn 3NF', 'Phụ thuộc hàm và các dạng chuẩn', 'Chapter3_session2.pdf', 'done');
    const todayTask = task('2026-11-05', 45, 'Truy vấn dữ liệu với câu lệnh SELECT', 'Viết các câu truy vấn SELECT cơ bản', 'Chapter4_session2.pdf');
    const offTask = task('2026-11-05', 45, 'Sinh học tế bào: ty thể', 'Đọc về ty thể và hô hấp tế bào', null);

    console.log('## Xếp câu vào tài liệu');
    const up = await call('POST', '/study/bank', { course: 'csdl', filename: 'bank.json', content: JSON.stringify(BANK) });
    check('Tải 10 câu lên được', up.status === 200 && up.json?.added === 10, JSON.stringify(up.json?.errors ?? up.json));
    const placement = await waitPlaced();
    check('Tự xếp ở nền sau khi tải, không còn câu chờ', placement?.pending === 0 && placement?.total === 10, JSON.stringify(placement));
    const list = (await call('GET', '/study/bank?course=csdl')).json;
    const by = (stem) => list.items.find((i) => i.stem.startsWith(stem));
    const sel = BANK.slice(0, 5).map((b) => by(b.stem.slice(0, 30)));
    check('Câu SQL được xếp vào slide chương 4', sel.filter((i) => i?.place?.doc.startsWith('Chapter4')).length >= 4, sel.map((i) => i?.place?.doc ?? '-').join(', '));
    const norm = BANK.slice(5, 8).map((b) => by(b.stem.slice(0, 30)));
    check('Câu chuẩn hóa được xếp vào slide chương 3', norm.filter((i) => i?.place?.doc.startsWith('Chapter3')).length >= 2, norm.map((i) => i?.place?.doc ?? '-').join(', '));
    const off = by('Thủ đô của nước Pháp');
    check('Câu ngoài tài liệu không bị xếp bừa', off && off.place === null && off.placed === true, JSON.stringify(off?.place));
    check('Câu đã xếp có vị trí trang', sel.every((i) => !i?.place || /\d/.test(i.place.pages)), sel.map((i) => i?.place?.pages ?? '-').join(', '));
    const withTopic = list.items.filter((i) => i.place && i.docTopic);
    check('Câu đã xếp có chủ đề của tài liệu', withTopic.length >= list.items.filter((i) => i.place).length - 1 && withTopic.length > 0, `${withTopic.length}/${list.items.filter((i) => i.place).length}`);
    check('Nhãn chương của người dùng không bị đổi', list.items.every((i) => i.topic === null));

    console.log('## Nút "Xếp theo tài liệu"');
    const again = await call('POST', '/study/bank/place', { course: 'csdl', again: true });
    check('Xếp lại tất cả trả về số liệu', again.status === 200 && again.json?.pending === 0 && again.json?.total === 10, JSON.stringify(again.json));
    const noDocs = await call('POST', '/study/bank/place', { course: 'khong-co' });
    check('Môn không có thật bị từ chối', noDocs.status >= 400 && noDocs.status < 500, String(noDocs.status));

    console.log('## Sửa câu hỏi');
    const target = by('Mệnh đề ORDER BY');
    const patched = await call('PATCH', `/study/bank/${target.id}`, { stem: 'Mệnh đề ORDER BY của câu lệnh SELECT được dùng để làm gì?', options: ['Sắp xếp kết quả truy vấn', 'Lọc dòng', 'Nhóm dòng', 'Xóa dòng'], key: 0 });
    check('Sửa câu thì vị trí cũ bị xoá', patched.status === 200 && first(`SELECT (place IS NULL AND doc_topic_id IS NULL)::text FROM quiz_item WHERE id = ${target.id}`) !== 'false');
    await waitPlaced();
    check('Sau khi sửa, câu được xếp lại ở nền', first(`SELECT (place IS NOT NULL)::text FROM quiz_item WHERE id = ${target.id}`) === 'true');

    console.log('## Bài cuối buổi theo bài học');
    const s1 = await session(todayTask);
    const topicIds = psql(`SELECT topic_id FROM task_topic WHERE task_id = ${todayTask}`).split('\n').filter(Boolean);
    check('Nhiệm vụ hôm nay có chủ đề (tìm theo tiêu đề)', s1.status === 200 && topicIds.length > 0 && s1.json?.focus?.topics?.length > 0, JSON.stringify(s1.json?.focus));
    check('Không ghi vào task.topic_id (chủ đề của người dùng không chặn xoá tài khoản)', first(`SELECT COUNT(*) FROM task WHERE plan_id = ${plan} AND topic_id IS NOT NULL`) === '0');
    const f = s1.json?.focus;
    check('Đếm câu theo hôm nay / ôn buổi trước / khác khớp tổng số', f && f.today + f.earlier + f.other === s1.json.items.length && s1.json.items.length > 0, JSON.stringify(f));
    const own = psql(`SELECT id FROM quiz_item WHERE user_id = '${uid}' AND origin = 'provided' AND doc_topic_id = ANY(ARRAY[${topicIds.join(',') || 0}]) ORDER BY id`).split('\n').filter(Boolean);
    const got = new Set(s1.json.items.map((i) => i.id));
    check('Câu của bạn thuộc chủ đề hôm nay đều có trong bài (tối đa 7)', own.length > 0 && own.slice(0, 7).every((id) => got.has(id)), `chủ đề có ${own.length} câu`);
    const earlierTopics = psql(`SELECT topic_id FROM task_topic WHERE task_id = ${earlier}`).split('\n').filter((x) => x && !topicIds.includes(x));
    check('Buổi trước có chủ đề riêng và bài có câu ôn lại', earlierTopics.length > 0 && f?.earlier > 0, `${JSON.stringify(f)} · chủ đề buổi trước ${earlierTopics.length}`);
    check('Câu ngoài tài liệu không đứng trước câu theo bài', !(own.length && got.has(String(by('Thủ đô của nước Pháp').id)) && f.today < Math.min(7, own.length)));
    const s2 = await session(todayTask);
    check('Gọi lại cho đúng bộ câu như lần trước', JSON.stringify(s2.json.items.map((i) => i.id)) === JSON.stringify(s1.json.items.map((i) => i.id)));
    check('Câu của bạn hiện vị trí trong tài liệu', s1.json.items.some((i) => /Chapter\d/.test(i.source)), s1.json.items.map((i) => i.source).slice(0, 3).join(' | '));
    check('Câu chưa có chương hiện chủ đề của tài liệu thay cho "Chưa phân chương"', s1.json.items.some((i) => /\.pdf/.test(i.source) && i.topic !== 'Chưa phân chương'), s1.json.items.map((i) => i.topic).slice(0, 4).join(' | '));
    check('Số câu theo độ dài nhiệm vụ (45 phút = 10)', s1.json.want === 10);

    const s3 = await session(offTask);
    check('Nhiệm vụ ngoài tài liệu không có chủ đề, quiz vẫn chạy như cũ', s3.status === 200 && s3.json.focus === null && Array.isArray(s3.json.items), JSON.stringify(s3.json?.focus));
    const other = await call('GET', `/quiz/session?task=999999`);
    check('Nhiệm vụ không phải của mình bị từ chối', other.status === 404);
  } finally {
    psql(`DELETE FROM app_user WHERE email LIKE 'place-test-%@example.test'`);
    check('Đã xoá tài khoản thử', first(`SELECT COUNT(*) FROM app_user WHERE email LIKE 'place-test-%@example.test'`) === '0');
  }
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  try {
    psql(`DELETE FROM app_user WHERE email LIKE 'place-test-%@example.test'`);
  } catch {
    /* ignore */
  }
  process.exit(1);
});
