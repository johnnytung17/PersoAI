// Edge cases of the uploaded question bank and of the 10/15/20-question end-of-session quiz, against a running backend.
// Run: node scripts/bank-api-tests.mjs   (needs backend :4000 (API=...), ai-service for PDF/DOCX, PostgreSQL in Docker `persoai-postgres`)
//      LLM=1 node scripts/bank-api-tests.mjs   also asks Claude to write the missing questions (costs a few cents)
// It registers two throwaway accounts (bank-test-*@example.test) and deletes them (and everything they own) at the end.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const API = process.env.API || 'http://localhost:4000';
const LLM = process.env.LLM === '1';
const STAMP = Date.now();
const PASSWORD = 'matkhau-thu-123';
const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
let pass = 0;
let fail = 0;
const out = [];
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`;
  out.push(line);
  if (!ok) console.log(line);
};
const section = (t) => {
  out.push('', `## ${t}`);
  console.log(`## ${t}`);
};
const psql = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER || 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', process.env.DB || 'persoai', '-At', '-c', sql], { encoding: 'utf8' }).trim();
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

/** A store-only ZIP, enough for a minimal DOCX. */
function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const nm = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nm.length, 26);
    parts.push(local, nm, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nm.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nm);
    offset += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const docx = (paras) =>
  zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
  });
/** A one-page PDF with plain Helvetica text lines (ASCII only). */
function pdf(lines) {
  const stream = 'BT /F1 11 Tf 72 760 Td 16 TL ' + lines.map((l) => `(${l.replace(/[()\\]/g, '')}) Tj T*`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let body = '%PDF-1.4\n';
  const pos = [];
  objs.forEach((o, i) => {
    pos.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, 'latin1');
}
const b64 = (buf) => Buffer.from(buf).toString('base64');
const csvOf = (n, tag, from = 1) => ['Câu hỏi,A,B,C,D,Đáp án,Giải thích', ...Array.from({ length: n }, (_, i) => `Câu hỏi ${tag} số ${i + from} của sinh viên?,đúng ${i + from},sai 1,sai 2,sai 3,A,Vì đúng ${i + from}`)].join('\n');

async function main() {
  out.push(`Question bank edge cases — ${new Date().toISOString()} — ${API} — LLM=${LLM ? 'on' : 'off'}`);
  const a = client();
  const b = client();
  const none = client();
  const ra = await a.call('POST', '/auth/register', { email: `bank-test-${STAMP}-a@example.test`, password: PASSWORD, displayName: 'Thử A', consent: true });
  const rb = await b.call('POST', '/auth/register', { email: `bank-test-${STAMP}-b@example.test`, password: PASSWORD, displayName: 'Thử B', consent: true });
  check('Tạo 2 tài khoản thử', ra.status === 201 && rb.status === 201);
  const uidA = ra.json?.user?.id;
  const uidB = rb.json?.user?.id;
  if (!uidA || !uidB) throw new Error('Không tạo được tài khoản thử; dừng.');
  try {
    await body(a, b, none, uidA, uidB);
  } finally {
    psql(`DELETE FROM app_user WHERE email LIKE 'bank-test-${STAMP}-%@example.test'`);
    check('Đã xoá 2 tài khoản thử và câu hỏi đi kèm', psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id IN ('${uidA}', '${uidB}')`) === '0' && psql(`SELECT COUNT(*) FROM app_user WHERE id IN ('${uidA}', '${uidB}')`) === '0');
  }
  out.push('', `Tổng: ${pass} đạt, ${fail} lỗi.`);
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}

async function body(a, b, none, uidA, uidB) {
  const mk = (uid, minutes, title) => {
    const goal = psql(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', 'csdl', 'Thử', '2026-12-31', 'high') RETURNING id`).split('\n')[0];
    const plan = psql(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '2026-11-02', 600) RETURNING id`).split('\n')[0];
    return (m, t) => Number(psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${plan}, '2026-11-05', ${m}, '${t}', 'x', 'y') RETURNING id`).split('\n')[0]);
  };
  const taskA = mk(uidA);
  const short = taskA(45, 'Ngắn');
  const mid = taskA(90, 'Vừa');
  const long = taskA(180, 'Dài');
  const taskB = mk(uidB)(45, 'Của B');
  const own = (uid) => `SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uid}' AND origin = 'provided'`;

  section('Xác thực và dữ liệu sai');
  check('Chưa đăng nhập: POST /study/bank → 401', (await none.call('POST', '/study/bank', { course: 'csdl', filename: 'a.csv', content: 'x' })).status === 401);
  check('Chưa đăng nhập: DELETE /study/bank → 401', (await none.call('DELETE', '/study/bank?course=csdl')).status === 401);
  check('Thiếu nội dung → 400', (await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.csv' })).status === 400);
  check('Nội dung toàn khoảng trắng → 400', (await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.csv', content: '  \n ' })).status === 400);
  check('PDF thiếu contentB64 → 400', (await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.pdf', content: 'x' })).status === 400);
  const badB64 = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.pdf', contentB64: '!!!không phải base64!!!' });
  check('Base64 hỏng → 422 có lý do', badB64.status === 422 && !!badB64.json?.message, JSON.stringify(badB64.json));
  const corrupt = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.pdf', contentB64: b64('đây không phải một file pdf thật, chỉ là chữ') });
  check('PDF hỏng → 422 có lý do, không lỗi 500', corrupt.status === 422 && !!corrupt.json?.message, `${corrupt.status} ${JSON.stringify(corrupt.json)}`);
  const badDocx = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.docx', contentB64: b64('không phải zip') });
  check('DOCX hỏng → 422 có lý do', badDocx.status === 422 && !!badDocx.json?.message, JSON.stringify(badDocx.json));
  const hdr = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.csv', content: 'Câu hỏi,A,B,C,D,Đáp án' });
  check('CSV chỉ có dòng tiêu đề → 0 câu, có lý do', hdr.status === 200 && hdr.json.added === 0 && hdr.json.errors.length === 1, JSON.stringify(hdr.json));
  const badJson = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.json', content: '[{"stem": ' });
  check('JSON sai cú pháp → 0 câu, có lý do', badJson.status === 200 && badJson.json.added === 0 && /cú pháp/.test(badJson.json.errors[0].message), JSON.stringify(badJson.json));
  const many = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.json', content: JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ stem: `Câu hỏi số ${i} có nội dung`, options: ['a', 'b', 'c', 'd'], key: 0 }))) });
  check('201 câu một lần → từ chối cả file', many.status === 200 && many.json.added === 0 && /tối đa 200/.test(many.json.errors[0].message));
  const strange = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'a.xlsx', content: 'PK binary-ish' });
  check('Đuôi lạ → không lỗi 500', strange.status === 200 && strange.json.added === 0);
  const noCourse = await a.call('POST', '/study/bank', { course: 'khong-co-mon-nay', filename: 'a.csv', content: csvOf(1, 'x') });
  check('Môn không tồn tại → lỗi 4xx, không 500', noCourse.status >= 400 && noCourse.status < 500, `${noCourse.status} ${JSON.stringify(noCourse.json)}`);
  check('Chưa có câu nào được lưu sau các lần lỗi', psql(own(uidA)) === '0');

  section('Tải lên hợp lệ: CSV, TXT, DOCX, PDF');
  const up = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo.csv', content: csvOf(12, 'CSV') + '\nCâu hỏng thiếu đáp án,1,2,3,4,,' });
  check('CSV: 12 câu đúng, 1 dòng lỗi báo theo số dòng', up.status === 200 && up.json.added === 12 && up.json.rejected === 1 && up.json.errors[0].row === 14, JSON.stringify(up.json));
  const txt = ['Câu 1. Khoá chính trong TXT dùng để làm gì?', 'A. Định danh', 'B. Sắp xếp', 'C. Nối', 'D. Mã hoá', 'Đáp án: A', 'Câu 2. Lệnh SQL nào lấy dữ liệu trong TXT?', 'A. INSERT', 'B. SELECT', 'C. DROP', 'D. DELETE', 'Đáp án: B'].join('\n');
  const tx = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo.txt', content: txt });
  check('TXT theo mẫu: 2 câu', tx.status === 200 && tx.json.added === 2, JSON.stringify(tx.json));
  const dx = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo.docx', contentB64: b64(docx(['Câu 1. Ngon ngu truy van trong DOCX la gi?', 'A. SQL', 'B. HTML', 'C. CSS', 'D. XML', 'Đáp án: A'])) });
  check('DOCX thật (qua ai-service): 1 câu', dx.status === 200 && dx.json.added === 1, JSON.stringify(dx.json));
  const pf = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo.pdf', contentB64: b64(pdf(['Cau 1. Khoa ngoai trong PDF dung de lam gi?', 'A. Tham chieu khoa chinh', 'B. Ma hoa', 'C. Sap xep', 'D. Xoa dong', 'Cau 2. Chuan hoa giup giam dieu gi trong PDF?', 'A. So cot', 'B. Du thua du lieu', 'C. So bang', 'D. So nguoi dung', 'Dap an: 1-A 2-B'])) });
  check('PDF thật, đáp án gom cuối file: 2 câu', pf.status === 200 && pf.json.added === 2, JSON.stringify(pf.json));
  const keys = psql(`SELECT string_agg(key::text, '' ORDER BY id) FROM quiz_item WHERE user_id = '${uidA}' AND stem LIKE '%PDF%'`);
  check('Đáp án PDF được ghép đúng số câu (A rồi B → 0 rồi 1)', keys === '01', keys);
  check('Tổng 17 câu của A', psql(own(uidA)) === '17');
  const dup = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo.csv', content: csvOf(12, 'CSV') });
  check('Tải lại cùng file: không nhân đôi', dup.status === 200 && dup.json.added === 0 && dup.json.total === 17);
  const [r1, r2] = await Promise.all([b.call('POST', '/study/bank', { course: 'csdl', filename: 'x.csv', content: csvOf(6, 'SONG') }), b.call('POST', '/study/bank', { course: 'csdl', filename: 'x.csv', content: csvOf(6, 'SONG') })]);
  check('Hai lần tải cùng lúc: chỉ lưu một bản', r1.status === 200 && r2.status === 200 && r1.json.added + r2.json.added === 6 && psql(own(uidB)) === '6', `${r1.json?.added}+${r2.json?.added}`);
  check('Câu có nội dung HTML/SQL được lưu nguyên văn, không lỗi', (await a.call('POST', '/study/bank', { course: 'csdl', filename: 'x.csv', content: `Câu hỏi,A,B,C,D,Đáp án\n"<script>alert(1)</script>'; DROP TABLE quiz_item;--",a1,b1,c1,d1,A` })).json?.added === 1 && psql(`SELECT COUNT(*) FROM quiz_item WHERE stem LIKE '%DROP TABLE quiz_item%' AND user_id = '${uidA}'`) === '1');
  psql(`DELETE FROM quiz_item WHERE user_id = '${uidA}' AND stem LIKE '%DROP TABLE quiz_item%'`);

  section('Chọn câu cho bài cuối buổi (10 / 15 / 20)');
  const sShort = (await a.call('GET', `/quiz/session?task=${short}`)).json;
  const sMid = (await a.call('GET', `/quiz/session?task=${mid}`)).json;
  const sLong = (await a.call('GET', `/quiz/session?task=${long}`)).json;
  // The bank may also hold AI questions shared by everyone; they fill the gaps after the student's own questions.
  const providedIds = new Set(psql(`SELECT id FROM quiz_item WHERE origin = 'provided' AND user_id IN ('${uidA}', '${uidB}')`).split('\n').filter(Boolean));
  const mine = (items) => items.filter((i) => providedIds.has(String(i.id)));
  const originOf = (items) => psql(`SELECT string_agg(DISTINCT origin, ',') FROM quiz_item WHERE id IN (${items.map((i) => Number(i.id)).join(',')})`);
  check('45 phút → 10 câu, đủ → không cần AI', sShort.items.length === 10 && sShort.want === 10 && originOf(sShort.items) === 'provided' && sShort.canGenerate === false);
  check('90 phút → 15 câu toàn câu của sinh viên', sMid.items.length === 15 && sMid.want === 15 && originOf(sMid.items) === 'provided');
  check('180 phút → muốn 20; 17 câu của sinh viên đứng đầu, thiếu thì cho AI soạn thêm', sLong.want === 20 && mine(sLong.items).length === 17 && sLong.items.slice(0, 17).every((i) => providedIds.has(String(i.id))) && sLong.canGenerate === (sLong.items.length < 20), `${sLong.items.length} câu, canGenerate=${sLong.canGenerate}`);
  check('Không gắn nhãn "AI tạo" cho câu của sinh viên', mine([...sShort.items, ...sMid.items, ...sLong.items]).every((i) => i.generated === false));
  check('Không kèm đáp án trong câu gửi về', sLong.items.every((i) => !('key' in i) && !('whyCorrect' in i)));
  check('Lấy lại lần nữa vẫn đúng bộ câu cũ (ổn định)', JSON.stringify((await a.call('GET', `/quiz/session?task=${short}`)).json.items.map((i) => i.id)) === JSON.stringify(sShort.items.map((i) => i.id)));
  const full = await a.call('POST', '/study/quiz', { taskId: mid });
  check('Nhiệm vụ đã đủ câu → từ chối soạn thêm (400), không gọi AI', full.status === 400 && /đủ câu/.test(full.json?.message ?? ''), `${full.status} ${JSON.stringify(full.json)}`);

  section('Cách ly giữa người dùng');
  const aItem = Number(sShort.items[0].id);
  check('B không chấm được câu của A (404)', (await b.call('POST', '/quiz/check', { itemId: aItem, choice: 0 })).status === 404);
  const bSes = (await b.call('GET', `/quiz/session?task=${taskB}`)).json;
  check('Bài của B không chứa câu của sinh viên A', bSes.items.every((i) => !providedIds.has(String(i.id)) || mine([i]).length === 0 || false) || mine(bSes.items).every((i) => psql(`SELECT user_id FROM quiz_item WHERE id = ${Number(i.id)}`) === uidB));
  check('B nộp bài có câu của A → 400', (await b.call('POST', '/quiz/finish', { taskId: taskB, kind: 'end_of_session', answers: [{ itemId: aItem, choice: 0 }] })).status === 400);
  check('B xoá bộ câu: chỉ xoá của B (A vẫn 17)', (await b.call('DELETE', '/study/bank?course=csdl')).json?.deleted === 6 && psql(own(uidA)) === '17');
  check('B không xem được câu của A qua nhiệm vụ của A (404)', (await b.call('GET', `/quiz/session?task=${long}`)).status === 404);

  section('Làm bài 20 câu và lưu kết quả');
  psql(`INSERT INTO quiz_item (user_id, course_id, origin, stem, options, key, status) SELECT '${uidA}', 'csdl', 'provided', 'Câu hỏi bổ sung số ' || g || ' của sinh viên?', '["a","b","c","d"]'::jsonb, 0, 'active' FROM generate_series(1, 3) g`);
  const s20 = (await a.call('GET', `/quiz/session?task=${long}`)).json;
  check('Đủ 20 câu cho nhiệm vụ 180 phút, không cần AI nữa', s20.items.length === 20 && s20.canGenerate === false && mine(s20.items).length >= 17);
  const answers20 = s20.items.map((i, k) => ({ itemId: Number(i.id), choice: k < 14 ? 0 : 1 })); // key is A (0) for these items except the template ones: count what the server says
  const fin = await a.call('POST', '/quiz/finish', { taskId: long, kind: 'end_of_session', answers: answers20 });
  check('Lưu bài 20 câu → 200', fin.status === 200 || fin.status === 201, JSON.stringify(fin.json)?.slice(0, 150));
  check('Số câu sai vào hàng đợi làm lại khớp kết quả', fin.json?.pendingRedo === psql(`SELECT COUNT(*) FROM retest_item WHERE user_id = '${uidA}' AND status = 'pending'`) * 1 && fin.json.pendingRedo > 0, JSON.stringify(fin.json)?.slice(0, 150));
  check('Phiên lưu planned_items = 20', psql(`SELECT planned_items FROM quiz_session WHERE user_id = '${uidA}' AND task_id = ${long}`) === '20');
  const over = await a.call('POST', '/quiz/finish', { taskId: short, kind: 'end_of_session', answers: Array.from({ length: 21 }, (_, i) => ({ itemId: 100000 + i, choice: 0 })) });
  check('21 câu trả lời → 400', over.status === 400);
  const flag = await a.call('POST', '/study/flag', { itemId: aItem });
  check('Báo lỗi câu của sinh viên: ghi nhận, câu vẫn còn trong bộ', flag.status === 200 && flag.json?.flagged === true && psql(`SELECT status FROM quiz_item WHERE id = ${aItem}`) === 'active' && psql(`SELECT COUNT(*) FROM question_report WHERE item_id = ${aItem}`) === '1', `${flag.status} ${JSON.stringify(flag.json)}`);

  section('Xoá bộ câu hỏi');
  const del = await a.call('DELETE', '/study/bank?course=csdl');
  check('Xoá toàn bộ câu của A (kể cả câu đã làm)', del.status === 200 && del.json.deleted === 20 && psql(own(uidA)) === '0', JSON.stringify(del.json));
  check('Không còn lượt làm, hàng đợi làm lại, thẻ ôn của các câu đã xoá', psql(`SELECT COUNT(*) FROM retest_item WHERE user_id = '${uidA}' AND quiz_item_id IS NOT NULL`) === '0' && psql(`SELECT COUNT(*) FROM quiz_attempt qa JOIN quiz_session s ON s.id = qa.session_id WHERE s.user_id = '${uidA}'`) === '0');
  const after = (await a.call('GET', `/quiz/session?task=${short}`)).json;
  check('Sau khi xoá, bài cuối buổi không còn câu của A', after.items.every((i) => !mine(s20.items).some((x) => x.id === i.id)));
  check('Xoá lần nữa → 0, không lỗi', (await a.call('DELETE', '/study/bank?course=csdl')).json?.deleted === 0);

  section('Giới hạn 500 câu mỗi môn');
  psql(`INSERT INTO quiz_item (user_id, course_id, origin, stem, options, key, status) SELECT '${uidB}', 'csdl', 'provided', 'Câu hỏi đầy bộ số ' || g, '["a","b","c","d"]'::jsonb, 0, 'active' FROM generate_series(1, 495) g`);
  const lim = await b.call('POST', '/study/bank', { course: 'csdl', filename: 'x.csv', content: csvOf(10, 'GIOIHAN') });
  check('Đã 495 câu, tải 10 → thêm 5, từ chối 5 có lý do', lim.status === 200 && lim.json.added === 5 && lim.json.rejected === 5 && /tối đa 500/.test(lim.json.errors[0].message) && lim.json.total === 500, JSON.stringify(lim.json)?.slice(0, 200));

  if (!LLM) {
    out.push('', '(bỏ qua phần AI soạn bù; chạy LLM=1 để thử)');
    return;
  }
  section('AI soạn bù phần còn thiếu (gọi Claude thật)');
  await b.call('DELETE', '/study/bank?course=csdl');
  const part = await a.call('POST', '/study/bank', { course: 'csdl', filename: 'bo.csv', content: csvOf(12, 'BU') });
  check('A có 12 câu của mình', part.json?.added === 12);
  const sBefore = (await a.call('GET', `/quiz/session?task=${long}`)).json;
  check('Nhiệm vụ 180 phút: 12 câu của sinh viên + câu dùng chung, được phép soạn thêm', sBefore.items.length < 20 && sBefore.want === 20 && sBefore.canGenerate === true);
  const t0 = Date.now();
  const gen = await a.call('POST', '/study/quiz', { taskId: long });
  const secs = Math.round((Date.now() - t0) / 1000);
  check('AI soạn đúng phần thiếu và có câu', gen.status === 200 && gen.json.requested === 20 - sBefore.items.length && gen.json.items.length >= 1, `${gen.status} ${gen.json?.items?.length} câu/${gen.json?.requested}, ${secs}s ${JSON.stringify(gen.json)?.slice(0, 120)}`);
  const sAfter = (await a.call('GET', `/quiz/session?task=${long}`)).json;
  const firstTwelve = sAfter.items.slice(0, 12);
  check('Bài cuối buổi = 12 câu của sinh viên trước, rồi câu AI', firstTwelve.every((i) => i.generated === false) && sAfter.items.slice(12).every((i) => i.generated === true) && sAfter.items.length === Math.min(20, sBefore.items.length + gen.json.items.length), `${sAfter.items.length} câu`);
  check('Câu AI có nguồn tài liệu (trang) và chỉ của A', sAfter.items.slice(12).every((i) => /trang|Tài liệu/.test(i.source)) && psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id = '${uidA}' AND origin = 'generated'`) === String(gen.json.items.length));
  console.log(`   (soạn ${gen.json?.items?.length} câu mất ${secs}s)`);
}

main()
  .catch((e) => {
    console.error(e);
    out.push('', `LỖI: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    writeFileSync(process.env.BANK_LOG || root('docs/bank-api-tests.log'), out.join('\n') + '\n', 'utf8');
  });
