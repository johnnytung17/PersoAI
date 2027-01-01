// Question bank from photos/scanned PDFs: POST /study/bank/scan (read, nothing saved) and /study/bank/save (confirmed questions).
// Run after `npm run build`:  node scripts/scan-tests.mjs
// Starts its own backend (:4101) and a fake ai-service (:5101) — no Claude calls, no cost. Needs PostgreSQL in Docker `persoai-postgres`.
// Registers two throwaway accounts (scan-test-*@example.test) and deletes them (and everything they own) at the end.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const PORT = 4101;
const AI_PORT = 5101;
const API = `http://localhost:${PORT}`;
const STAMP = Date.now();
const PASSWORD = 'matkhau-thu-123';
const root = fileURLToPath(new URL('..', import.meta.url));
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
};
const psql = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER || 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', process.env.DB || 'persoai', '-At', '-c', sql], { encoding: 'utf8' }).trim();

const LINES = [
  'Câu 1. Khoá chính dùng để làm gì?', 'A. Định danh duy nhất mỗi dòng', 'B. Sắp xếp các dòng', 'C. Nối hai bảng', 'D. Mã hoá dữ liệu', 'Đáp án: A',
  'Câu 2. Lệnh nào lấy dữ liệu từ bảng?', 'A. INSERT', 'B. SELECT', 'C. DELETE', 'D. DROP', // no answer in the picture
  'Câu 3. Lệnh nào xoá hẳn một bảng?', 'A. INSERT', 'B. SELECT', 'C. DELETE', 'D. DROP', 'Đáp án: D',
];
const seen = [];
const fake = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url !== '/study/ocr') return send(404, {});
    const body = JSON.parse(raw);
    seen.push(body);
    if (body.files[0].filename === 'blank.png') return send(422, { detail: { code: 'no_result', message: 'Không đọc được đề trắc nghiệm trong ảnh.' } });
    if (body.files[0].filename === 'budget.png') return send(429, { detail: { code: 'budget_exceeded', message: 'x' } });
    send(200, { lines: LINES, warnings: ['x.pdf: 1 trang quét được đọc bằng AI'], llm: { model: 'fake-1', tokensIn: 1200, tokensOut: 150, costUsd: 0.001 } });
  });
});

function client() {
  let cookie = '';
  return {
    async call(method, path, body) {
      const res = await fetch(`${API}/api${path}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
      if (set) cookie = set.split(';')[0];
      return { status: res.status, json: await res.json().catch(() => null) };
    },
  };
}
const file = (filename = 'good.png') => ({ filename, contentB64: Buffer.from('fake image bytes').toString('base64') });

async function waitUp(child) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error('backend thoát sớm');
    try {
      if ((await fetch(`${API}/api/health`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('backend không lên');
}

async function main() {
  await new Promise((r) => fake.listen(AI_PORT, r));
  const backend = spawn(process.execPath, ['dist/main.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), PY_URL: `http://localhost:${AI_PORT}`, DEMO_TODAY: '2026-11-05', PUBLIC_GATE: 'off' },
    stdio: 'ignore',
  });
  try {
    await waitUp(backend);
    await body();
  } finally {
    backend.kill();
    fake.close();
    psql(`DELETE FROM app_user WHERE email LIKE 'scan-test-${STAMP}-%@example.test'`);
    check('Đã xoá tài khoản thử', psql(`SELECT COUNT(*) FROM app_user WHERE email LIKE 'scan-test-${STAMP}-%@example.test'`) === '0');
    console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
    process.exitCode = fail ? 1 : 0;
  }
}

async function body() {
  const none = client();
  const a = client();
  const b = client();
  const ra = await a.call('POST', '/auth/register', { email: `scan-test-${STAMP}-a@example.test`, password: PASSWORD, displayName: 'Thử A', consent: true });
  const rb = await b.call('POST', '/auth/register', { email: `scan-test-${STAMP}-b@example.test`, password: PASSWORD, displayName: 'Thử B', consent: true });
  check('Tạo 2 tài khoản thử', ra.status === 201 && rb.status === 201);
  const uidA = ra.json.user.id;
  const uidB = rb.json.user.id;
  const own = (uid) => Number(psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uid}' AND origin = 'provided'`));

  check('Chưa đăng nhập: scan → 401', (await none.call('POST', '/study/bank/scan', { course: 'csdl', files: [file()] })).status === 401);
  check('Chưa đăng nhập: save → 401', (await none.call('POST', '/study/bank/save', { course: 'csdl', questions: [] })).status === 401);
  check('Scan không có file → 400', (await a.call('POST', '/study/bank/scan', { course: 'csdl', files: [] })).status === 400);
  check('Scan 7 file → 400', (await a.call('POST', '/study/bank/scan', { course: 'csdl', files: Array(7).fill(file()) })).status === 400);
  check('Scan file thiếu nội dung → 400', (await a.call('POST', '/study/bank/scan', { course: 'csdl', files: [{ filename: 'a.png' }] })).status === 400);
  check('Chưa gọi AI khi dữ liệu sai', seen.length === 0);

  const s = await a.call('POST', '/study/bank/scan', { course: 'csdl', files: [file('good.png'), file('page2.jpg')] });
  check('Scan → 200', s.status === 200, JSON.stringify(s.json));
  check('Đọc được 2 câu có đáp án, câu 2 (không có đáp án) bị loại và báo theo số câu', s.json?.questions?.length === 2 && s.json.errors.length === 1 && /^Câu 2: /.test(s.json.errors[0].message) && !/Câu 0/.test(s.json.errors[0].message), JSON.stringify(s.json?.errors));
  check('Câu đọc được có đáp án đúng (A, D)', s.json?.questions?.map((q) => q.key).join() === '0,3');
  check('Scan chưa lưu gì', own(uidA) === 0);
  check('Chuyển nguyên các file cho ai-service', seen[0]?.files?.length === 2 && seen[0].files[0].filename === 'good.png' && seen[0].files[0].content_b64 === file().contentB64);
  check('Ghi vào llm_call_log (bank_ocr)', psql(`SELECT COUNT(*) FROM llm_call_log WHERE user_id = '${uidA}' AND purpose = 'bank_ocr'`) === '1');
  check('Trả về cảnh báo và số lượt quét còn lại', s.json?.warnings?.length === 1 && s.json.scansLeft === 9);

  const edited = s.json.questions.map((q, i) => ({ ...q, stem: i === 0 ? 'Khoá chính dùng để làm gì trong một bảng?' : q.stem }));
  const save = await a.call('POST', '/study/bank/save', { course: 'csdl', questions: edited });
  check('Save 2 câu đã sửa → 200, added = 2', save.status === 200 && save.json.added === 2 && save.json.total === 2, JSON.stringify(save.json));
  check('Lưu đúng nội dung đã sửa, origin provided, của A', psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uidA}' AND origin = 'provided' AND stem = 'Khoá chính dùng để làm gì trong một bảng?'`) === '1');
  check('Không lưu chữ thừa gửi kèm (duplicate)', !psql(`SELECT options::text FROM quiz_item WHERE user_id = '${uidA}' LIMIT 1`).includes('duplicate'));

  const again = await a.call('POST', '/study/bank/scan', { course: 'csdl', files: [file()] });
  check('Scan lại: câu đã lưu nguyên văn được đánh dấu duplicate (câu đã sửa thì không)', again.json?.questions?.map((q) => q.duplicate).join() === 'false,true', JSON.stringify(again.json?.questions?.map((q) => q.duplicate)));
  const dup = await a.call('POST', '/study/bank/save', { course: 'csdl', questions: again.json.questions });
  check('Save lại: câu trùng bị từ chối, câu khác nguyên văn (đã sửa trước đó) được thêm', dup.json?.added === 1 && dup.json.rejected === 1 && /đã có trong bộ/.test(dup.json.errors[0].message) && own(uidA) === 3, JSON.stringify(dup.json));

  const bad = await a.call('POST', '/study/bank/save', {
    course: 'csdl',
    questions: [
      { stem: 'Câu hợp lệ thứ nhất này', options: ['a1', 'b1', 'c1', 'd1'], key: 1 },
      { stem: 'Đáp án ngoài khoảng A–D', options: ['a2', 'b2', 'c2', 'd2'], key: 9 },
      { stem: 'Thiếu một lựa chọn', options: ['a3', 'b3', 'c3'], key: 0 },
      { stem: 'Hai lựa chọn giống nhau', options: ['x', 'x', 'y', 'z'], key: 0 },
      'không phải đối tượng',
      null,
    ],
  });
  check('Save: câu hợp lệ vẫn được lưu, câu sai bị từ chối kèm số câu', bad.json?.added === 1 && bad.json.rejected === 5 && bad.json.errors.every((e) => /^Câu \d+:/.test(e.message)), JSON.stringify(bad.json));
  check('Save rỗng → 400', (await a.call('POST', '/study/bank/save', { course: 'csdl', questions: [] })).status === 400);
  check('Save 201 câu → 400', (await a.call('POST', '/study/bank/save', { course: 'csdl', questions: Array(201).fill({}) })).status === 400);
  check('Dữ liệu của B không bị đụng', own(uidB) === 0);

  const five = await a.call('POST', '/study/bank/save', { course: 'csdl', questions: [{ stem: 'Câu năm lựa chọn để thử làm bài', options: ['m1', 'm2', 'm3', 'm4', 'm5'], key: 4 }] });
  check('Save câu 5 lựa chọn (đáp án E) → thêm được', five.json?.added === 1, JSON.stringify(five.json));
  const idOf = (stem) => Number(psql(`SELECT id FROM quiz_item WHERE user_id = '${uidA}' AND stem = '${stem}'`));
  const fiveId = idOf('Câu năm lựa chọn để thử làm bài');
  const fourId = idOf('Câu hợp lệ thứ nhất này');
  const e = await a.call('POST', '/quiz/check', { itemId: fiveId, choice: 4 });
  check('Quiz check chọn E ở câu 5 lựa chọn → đúng, key = 4', e.status === 200 && e.json.correct === true && e.json.key === 4, JSON.stringify(e.json));
  check('Quiz check chọn E ở câu 4 lựa chọn → 400', (await a.call('POST', '/quiz/check', { itemId: fourId, choice: 4 })).status === 400);
  check('Quiz check chọn 5 (ngoài A–E) → 400', (await a.call('POST', '/quiz/check', { itemId: fiveId, choice: 5 })).status === 400);
  const fin = await a.call('POST', '/study/finish', { course: 'csdl', answers: [{ itemId: fiveId, choice: 2, hintUsed: false, seconds: 5 }, { itemId: fourId, choice: 4, hintUsed: false, seconds: 5 }] });
  check('Finish: chọn E ở câu 4 lựa chọn bị từ chối (400)', fin.status === 400, `${fin.status} ${JSON.stringify(fin.json)}`);


  // ---- browser preflight: the page edits a question with PATCH and removes one with DELETE, so CORS must allow them
  for (const method of ['PATCH', 'DELETE', 'POST', 'GET']) {
    const pre = await fetch(`${API}/api/study/bank/1`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'content-type' } });
    check(`CORS preflight cho ${method} /study/bank/:id`, pre.status < 300 && (pre.headers.get('access-control-allow-methods') ?? '').split(',').map((m) => m.trim()).includes(method), `${pre.status} ${pre.headers.get('access-control-allow-methods')}`);
  }

  // ---- practice from the bank, list, edit, delete
  const list = await a.call('GET', '/study/bank?course=csdl');
  check('Danh sách bộ câu hỏi của A: đủ câu, có đáp án và thống kê', list.status === 200 && list.json.items.length === own(uidA) && list.json.items.every((i) => i.attempts === 0 && Array.isArray(i.options)), JSON.stringify(list.json)?.slice(0, 200));
  check('Danh sách của B rỗng (không thấy câu của A)', (await b.call('GET', '/study/bank?course=csdl')).json?.items?.length === 0);
  check('Chưa đăng nhập: danh sách → 401', (await none.call('GET', '/study/bank?course=csdl')).status === 401);

  check('Luyện bộ: số câu 0 → 400', (await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 0 })).status === 400);
  check('Luyện bộ khi bộ trống (B) → 400', (await b.call('POST', '/study/bank/practice', { course: 'csdl', count: 5 })).status === 400);
  check('Chưa đăng nhập: luyện bộ → 401', (await none.call('POST', '/study/bank/practice', { course: 'csdl', count: 5 })).status === 401);
  psql(`DELETE FROM quiz_check WHERE user_id = '${uidA}'`); // a question answered today would wait until tomorrow
  const pr = await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 5 });
  check('Luyện bộ 5 câu → 200, đủ 5 câu khác nhau, không lộ đáp án', pr.status === 200 && pr.json.items.length === 5 && new Set(pr.json.items.map((i) => i.id)).size === 5 && pr.json.items.every((i) => !('key' in i)), JSON.stringify(pr.json)?.slice(0, 200));
  const n3 = await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 3 });
  check('Luyện bộ: nhập số câu tuỳ ý (3) → 200, đúng 3 câu', n3.status === 200 && n3.json.items.length === 3);
  const nAll = await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 'all' });
  check('Luyện bộ: tất cả → mọi câu của bộ', nAll.status === 200 && nAll.json.items.length === own(uidA) && nAll.json.requested === own(uidA), `${nAll.json?.items?.length}/${own(uidA)}`);
  check('Luyện bộ: số quá lớn / không phải số → 400', (await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 201 })).status === 400 && (await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 'abc' })).status === 400);
  const first = pr.json.items[0];
  const lockedChoice = await a.call('POST', '/quiz/check', { itemId: Number(first.id), choice: 0 });
  const done = await a.call('POST', '/study/finish', { course: 'csdl', answers: pr.json.items.map((i, n) => ({ itemId: Number(i.id), choice: n === 0 ? lockedChoice.json.key : (lockedChoice.json.key + 1) % 4, hintUsed: false })) });
  check('Làm xong bài luyện bộ → lưu kết quả', done.status === 200, `${done.status} ${JSON.stringify(done.json)}`);
  const after = (await a.call('GET', '/study/bank?course=csdl')).json.items;
  check('Danh sách có thống kê sau khi làm: 5 câu có lượt làm', after.filter((i) => i.attempts > 0).length === 5);
  const pr2 = await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 5 });
  const tried = new Set(after.filter((i) => i.attempts > 0).map((i) => String(i.id)));
  const untriedLeft = after.filter((i) => i.attempts === 0).length;
  // Only the first answer of a day counts, so a question answered today waits until tomorrow.
  check('Vòng sau chỉ gồm câu chưa làm hôm nay; hết câu thì báo rõ', untriedLeft ? pr2.json.items.length === Math.min(5, untriedLeft) && pr2.json.items.every((i) => !tried.has(i.id)) : pr2.status === 400 && /hôm nay/i.test(pr2.json.message), `${untriedLeft} câu chưa làm, ${pr2.status} ${pr2.json.message ?? ''}`);

  const target = after.find((i) => i.options.length === 4 && i.attempts === 0) ?? after[0];
  const edit = await a.call('PATCH', `/study/bank/${target.id}`, { stem: 'Đề đã được sửa lại cho rõ hơn', options: ['p1', 'p2', 'p3', 'p4', 'p5'], key: 4 });
  check('Sửa câu (thành 5 lựa chọn, đáp án E) → 200', edit.status === 200 && edit.json.key === 4 && edit.json.options.length === 5, JSON.stringify(edit.json));
  check('Sửa với nội dung sai → 400', (await a.call('PATCH', `/study/bank/${target.id}`, { stem: 'Ngắn', options: ['a', 'b', 'c', 'd'], key: 0 })).status === 400);
  check('Sửa thành câu trùng câu khác → 400', (await a.call('PATCH', `/study/bank/${target.id}`, { stem: after.find((i) => i.id !== target.id).stem, options: ['a', 'b', 'c', 'd'], key: 0 })).status === 400);
  check('B không sửa được câu của A → 404', (await b.call('PATCH', `/study/bank/${target.id}`, { stem: 'Đề của người khác bị sửa', options: ['a', 'b', 'c', 'd'], key: 0 })).status === 404);
  check('B không xoá được câu của A → 404', (await b.call('DELETE', `/study/bank/${target.id}`)).status === 404);
  check('Mã câu không phải số → 400', (await a.call('PATCH', '/study/bank/abc', {})).status === 400);
  const before = own(uidA);
  const del = await a.call('DELETE', `/study/bank/${target.id}`);
  check('Xoá một câu → còn n-1 câu', del.status === 200 && del.json.total === before - 1 && own(uidA) === before - 1, JSON.stringify(del.json));
  check('Xoá lại câu đã xoá → 404', (await a.call('DELETE', `/study/bank/${target.id}`)).status === 404);


  // ---- chapters: from the question number, one name for all, or none; practice by chapter
  const q5 = (stem, label) => ({ stem, options: ['một', 'hai', 'ba', 'bốn'], key: 1, label });
  const ch1 = await a.call('POST', '/study/bank/save', { course: 'csdl', chapterMode: 'number', questions: [q5('Chương hai câu năm có đề này', '2.5.'), q5('Chương hai câu mười có đề này', '2.10'), q5('Chương ba câu một có đề này', '3.1'), q5('Câu bảy không có chương nào cả', '7')] });
  check('Lưu theo số câu → 4 câu', ch1.status === 200 && ch1.json.added === 4, JSON.stringify(ch1.json));
  const chs = (await a.call('GET', '/study/bank?course=csdl')).json;
  const names = Object.fromEntries(chs.chapters.map((c) => [c.name ?? '', c.n]));
  check('Chương lấy từ số đầu: Chương 2 có 2 câu, Chương 3 có 1 câu, câu "7" chưa có chương', names['Chương 2'] === 2 && names['Chương 3'] === 1 && names[''] >= 1, JSON.stringify(chs.chapters));
  check('Chương xếp theo số, "chưa có chương" ở cuối', chs.chapters[0].name === 'Chương 2' && chs.chapters.at(-1).name === null);
  check('Chế độ tự đặt tên mà thiếu tên → 400', (await a.call('POST', '/study/bank/save', { course: 'csdl', chapterMode: 'name', questions: [q5('Đề không có tên chương nào', '1')] })).status === 400);
  check('Chế độ phân chương lạ → 400', (await a.call('POST', '/study/bank/save', { course: 'csdl', chapterMode: 'xyz', questions: [q5('Đề có chế độ lạ nào đó', '1')] })).status === 400);
  const ch2 = await a.call('POST', '/study/bank/save', { course: 'csdl', chapterMode: 'name', chapterName: '  Hóa   hữu cơ ', questions: [q5('Đề thuộc chương tự đặt tên', '1')] });
  check('Tự đặt tên chương (khoảng trắng được gọn) → 200', ch2.status === 200 && ch2.json.added === 1);
  check('Tên chương dài quá → 400', (await a.call('POST', '/study/bank/save', { course: 'csdl', chapterMode: 'name', chapterName: 'x'.repeat(61), questions: [q5('Đề có tên chương quá dài', '1')] })).status === 400);
  const chapters2 = (await a.call('GET', '/study/bank?course=csdl')).json.chapters;
  check('Chương tự đặt hiện trong danh sách', chapters2.some((c) => c.name === 'Hóa hữu cơ' && c.n === 1), JSON.stringify(chapters2));
  const p2 = await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 5, chapter: 'Chương 2' });
  const listAll = (await a.call('GET', '/study/bank?course=csdl')).json.items;
  check('Luyện theo Chương 2 → chỉ 2 câu của chương đó', p2.status === 200 && p2.json.items.length === 2 && p2.json.items.every((i) => listAll.find((x) => String(x.id) === i.id)?.topic === 'Chương 2'), JSON.stringify(p2.json)?.slice(0, 150));
  const pn = await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 5, chapter: '' });
  check('Luyện câu chưa có chương → toàn câu không có chương', pn.status === 200 && pn.json.items.every((i) => !listAll.find((x) => String(x.id) === i.id)?.topic));
  check('Luyện chương không có → 400', (await a.call('POST', '/study/bank/practice', { course: 'csdl', count: 5, chapter: 'Chương 99' })).status === 400);
  const noCh = listAll.find((x) => !x.topic);
  const setCh = await a.call('PATCH', `/study/bank/${noCh.id}`, { stem: noCh.stem, options: noCh.options, key: noCh.key, chapter: 'Chương 3' });
  check('Sửa câu: gán vào Chương 3', setCh.status === 200 && (await a.call('GET', '/study/bank?course=csdl')).json.items.find((x) => x.id === noCh.id).topic === 'Chương 3');
  const unset = await a.call('PATCH', `/study/bank/${noCh.id}`, { stem: noCh.stem, options: noCh.options, key: noCh.key, chapter: null });
  check('Sửa câu: bỏ chương', unset.status === 200 && (await a.call('GET', '/study/bank?course=csdl')).json.items.find((x) => x.id === noCh.id).topic === null);
  const bulk = await a.call('POST', '/study/bank/chapter', { course: 'csdl', chapterName: 'Chương 1' });
  check('Đặt chương cho các câu chưa có chương → không còn câu nào chưa có chương', bulk.status === 200 && bulk.json.changed >= 1 && bulk.json.chapters.every((c) => c.name !== null), JSON.stringify(bulk.json));
  check('B không thấy chương của A', (await b.call('GET', '/study/bank?course=csdl')).json.chapters.length === 0);
  check('Đặt chương thiếu tên → 400', (await a.call('POST', '/study/bank/chapter', { course: 'csdl' })).status === 400);

  const blank = await b.call('POST', '/study/bank/scan', { course: 'csdl', files: [file('blank.png')] });
  check('AI không đọc được → 422 kèm lời nhắn', blank.status === 422 && /Không đọc được/.test(blank.json?.message ?? ''), JSON.stringify(blank.json));
  const budget = await b.call('POST', '/study/bank/scan', { course: 'csdl', files: [file('budget.png')] });
  check('Hết hạn mức LLM → 429', budget.status === 429);
  check('Lần quét lỗi không bị tính vào lượt', psql(`SELECT COUNT(*) FROM llm_call_log WHERE user_id = '${uidB}' AND purpose = 'bank_ocr'`) === '0');

  psql(`INSERT INTO llm_call_log (user_id, purpose, model, tokens_in, tokens_out, cost_usd) SELECT '${uidB}', 'bank_ocr', 'fake-1', 1, 1, 0 FROM generate_series(1, 10)`);
  const limited = await b.call('POST', '/study/bank/scan', { course: 'csdl', files: [file()] });
  check('Quá 10 lần/24 giờ → 429 và không gọi AI', limited.status === 429 && seen.length === 4, `${limited.status} seen=${seen.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
