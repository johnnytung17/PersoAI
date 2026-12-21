// Mentor–student chat tests (/api/chat/*) against a running backend. Creates throwaway accounts and deletes only those.
// Run: node backend/scripts/chat-tests.mjs   (API=http://localhost:4000 by default; needs PostgreSQL in Docker `persoai-postgres`)
// Note: the rate-limit case sends up to 30 messages in a minute from one throwaway mentor.
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://localhost:4000';
const STAMP = Date.now();
const SECRET = `BIMAT-${STAMP}`; // appears in a message; must never show up in a notification or an email
const pw = `pw-${STAMP}`;
const emails = { m1: `chat-m1-${STAMP}@example.test`, m2: `chat-m2-${STAMP}@example.test`, m3: `chat-m3-${STAMP}@example.test`, s1: `chat-s1-${STAMP}@example.test`, s2: `chat-s2-${STAMP}@example.test`, s3: `chat-s3-${STAMP}@example.test`, m4: `chat-m4-${STAMP}@example.test`, s4: `chat-s4-${STAMP}@example.test` };
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`);
}

async function call(method, path, cookie, body) {
  const res = await fetch(`${API}/api/${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
  return { status: res.status, json: await res.json().catch(() => null), cookie: set?.split(';')[0] };
}
const psql = (...sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-U', 'persoai', '-d', 'persoai', '-qAt', ...sql.flatMap((s) => ['-c', s])], { encoding: 'utf8' }).trim();
async function register(email, role, name) {
  const r = await call('POST', 'auth/register', '', { email, password: pw, displayName: name, consent: true, role });
  if (r.status !== 201) throw new Error(`register ${email}: ${r.status} ${JSON.stringify(r.json)}`);
  return { id: r.json.user.id, cookie: r.cookie };
}
/** A goal, an active plan and one task for the student; returns the task id. */
function seedTask(userId) {
  const out = psql(
    `WITH g AS (INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${userId}', 'csdl', 'chat test', '2027-01-01', 'high') RETURNING id),
          p AS (INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) SELECT id, 1, 'active', '2026-11-02', 300 FROM g RETURNING id)
     INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) SELECT id, '2026-11-05', 30, 'Chat test task', 'x', 'x' FROM p RETURNING id`,
  );
  return Number(out.split('\n')[0]);
}
async function link(mentor, student, studentEmail, decision = 'accepted') {
  const r = await call('POST', 'mentor/links', mentor.cookie, { email: studentEmail });
  if (r.status !== 201) throw new Error(`link: ${r.status} ${JSON.stringify(r.json)}`);
  if (decision) await call('POST', `mentor-links/${r.json.id}/decision`, student.cookie, { decision });
  return r.json.id;
}
const dataUrl = (type, bytes) => `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`;
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG1 = dataUrl('png', [...PNG_HEAD, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1]);
const JPG1 = dataUrl('jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
const padded = (head, n) => Buffer.concat([Buffer.from(head), Buffer.alloc(n - head.length)]);
async function getImage(u, id, msgId) {
  const res = await fetch(`${API}/api/chat/${id}/messages/${msgId}/image`, { headers: u.cookie ? { Cookie: u.cookie } : {} });
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
}
const msgs = (u, id, q = '') => call('GET', `chat/${id}/messages${q}`, u.cookie);
const send = (u, id, body) => call('POST', `chat/${id}/messages`, u.cookie, body);
const unreadChat = async (u, id) => (await call('GET', 'notifications', u.cookie)).json.items.filter((n) => n.kind === 'mentor_message' && !n.read);

try {
  const m1 = await register(emails.m1, 'mentor', 'Mentor Một');
  const m2 = await register(emails.m2, 'mentor', 'Mentor Hai');
  const m3 = await register(emails.m3, 'mentor', 'Mentor Ba');
  const s1 = await register(emails.s1, 'student', 'Học viên Một');
  const s2 = await register(emails.s2, 'student', 'Học viên Hai');
  const s3 = await register(emails.s3, 'student', 'Học viên Ba');
  const m4 = await register(emails.m4, 'mentor', 'Mentor Bốn');
  const s4 = await register(emails.s4, 'student', 'Học viên Bốn');
  const task1 = seedTask(s1.id);
  const task2 = seedTask(s2.id);
  psql(`UPDATE app_user SET email_verified_at = now() WHERE id = '${s1.id}'`); // reminders need a verified address
  await call('PUT', 'notifications/settings', s1.cookie, { emailReminders: true });

  // ---- Before the link is accepted
  const L = await link(m1, s1, emails.s1, null);
  check('Link chờ duyệt: mentor chưa đọc được (404)', (await msgs(m1, L)).status === 404);
  check('Link chờ duyệt: mentor chưa gửi được (404)', (await send(m1, L, { body: 'xin chào' })).status === 404);
  check('Link chờ duyệt: học viên cũng chưa vào được (404)', (await msgs(s1, L)).status === 404);
  await call('POST', `mentor-links/${L}/decision`, s1.cookie, { decision: 'accepted' });

  // ---- Basic flow
  const hello = await send(m1, L, { body: '  Chào em, tuần này em thế nào?  ' });
  check('Mentor gửi tin (201) và tin được cắt khoảng trắng', hello.status === 201 && hello.json?.body === 'Chào em, tuần này em thế nào?' && hello.json?.mine === true, JSON.stringify(hello.json));
  const first = await msgs(s1, L);
  check('Học viên thấy tin của mentor, không phải tin của mình', first.status === 200 && first.json.messages.length === 1 && first.json.messages[0].mine === false && first.json.thread.side === 'student' && first.json.thread.canSend === true, JSON.stringify(first.json));
  check('Đọc tin không tự đánh dấu đã đọc (GET không đổi dữ liệu)', (await msgs(m1, L)).json.messages[0].read === false);
  const reply = await send(s1, L, { body: 'Em ổn ạ, em đang ôn chương 3.' });
  check('Học viên trả lời được (không cần mentor nhắn trước)', reply.status === 201);

  const th1 = await call('GET', 'chat/threads', s1.cookie);
  const th2 = await call('GET', 'chat/threads', m1.cookie);
  check('Danh sách cuộc trò chuyện của học viên: 1 thread, 1 tin chưa đọc, tin cuối là của mình', th1.json?.length === 1 && th1.json[0].unread === 1 && th1.json[0].last?.mine === true && th1.json[0].other.name === 'Mentor Một', JSON.stringify(th1.json));
  check('Danh sách của mentor: 1 tin chưa đọc từ học viên', th2.json?.length === 1 && th2.json[0].unread === 1 && th2.json[0].other.name === 'Học viên Một', JSON.stringify(th2.json));

  const detail = await call('GET', `mentor/students/${s1.id}`, m1.cookie);
  check('Trang chi tiết học viên của mentor trả linkId đúng để mở chat', detail.status === 200 && detail.json?.linkId === String(L), `${detail.status} ${detail.json?.linkId}`);

  // ---- Mark as read touches only the other party's messages
  check('POST read (200)', (await call('POST', `chat/${L}/read`, s1.cookie)).status === 200);
  const afterRead = (await msgs(m1, L)).json.messages;
  check('Học viên đọc xong: tin của mentor đã đọc, tin của chính học viên vẫn chưa', afterRead[0].read === true && afterRead[1].read === false, JSON.stringify(afterRead));

  // ---- Outsiders: same 404 as a link that does not exist (IDOR)
  for (const [who, u] of [['học viên khác', s2], ['mentor khác', m2], ['mentor khác (đoán linkId)', m3]]) {
    check(`${who} đọc thread của người khác: 404`, (await msgs(u, L)).status === 404);
    check(`${who} gửi vào thread của người khác: 404`, (await send(u, L, { body: 'chen ngang' })).status === 404);
    check(`${who} đánh dấu đã đọc thread của người khác: 404`, (await call('POST', `chat/${L}/read`, u.cookie)).status === 404);
  }
  check('Thread không tồn tại cũng 404 (không phân biệt với của người khác)', (await msgs(m2, 2147483647)).status === 404);
  check('linkId quá lớn: 404, không lỗi 500', (await msgs(m2, '99999999999999')).status === 404);
  check('linkId không phải số: 400', (await msgs(m2, 'abc')).status === 400);
  check('Chưa đăng nhập: 401 (đọc, gửi, danh sách)', (await call('GET', `chat/${L}/messages`, '')).status === 401 && (await call('POST', `chat/${L}/messages`, '', { body: 'x' })).status === 401 && (await call('GET', 'chat/threads', '')).status === 401);
  check('Thread của người ngoài không hiện trong danh sách của họ', (await call('GET', 'chat/threads', s2.cookie)).json.length === 0 && (await call('GET', 'chat/threads', m2.cookie)).json.length === 0);
  check('Không giả được người gửi qua body (senderId/linkId bị bỏ qua)', (await send(s1, L, { body: 'giả mạo', senderId: m1.id, link_id: 1 })).json?.mine === true);

  // ---- Validation
  const bad = { 'tin rỗng': { body: '' }, 'chỉ có khoảng trắng': { body: '   \n ' }, 'thiếu body': {}, 'body là số': { body: 5 }, 'body là mảng': { body: ['a'] }, 'tin 1001 ký tự': { body: 'a'.repeat(1001) } };
  for (const [name, b] of Object.entries(bad)) check(`Từ chối ${name} (400)`, (await send(m1, L, b)).status === 400);
  check('Nhận tin đúng 1000 ký tự', (await send(m1, L, { body: 'b'.repeat(1000) })).status === 201);
  check('Body rỗng hoàn toàn: 400, không 500', (await call('POST', `chat/${L}/messages`, m1.cookie)).status === 400);

  // ---- Task link: the task must belong to the student of this link
  const withTask = await send(m1, L, { body: 'Việc này em làm chưa?', taskId: task1 });
  check('Gắn nhiệm vụ của chính học viên: được', withTask.status === 201 && withTask.json?.task?.id === String(task1), JSON.stringify(withTask.json));
  check('Mentor thấy tên nhiệm vụ đã gắn', (await msgs(m1, L)).json.messages.some((m) => m.task?.title === 'Chat test task'));
  check('Học viên cũng gắn được nhiệm vụ của mình', (await send(s1, L, { body: 'Em hỏi về việc này', taskId: String(task1) })).status === 201);
  check('Gắn nhiệm vụ của học viên khác: 400', (await send(m1, L, { body: 'x', taskId: task2 })).status === 400);
  check('Học viên gắn nhiệm vụ của người khác: 400', (await send(s1, L, { body: 'x', taskId: task2 })).status === 400);
  for (const t of ['abc', -1, 1.5, 0, 99999999999]) check(`taskId không hợp lệ (${t}): 400`, (await send(m1, L, { body: 'x', taskId: t })).status === 400);

  // ---- Text is stored and returned verbatim (React escapes it on screen)
  const xss = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  await send(m1, L, { body: xss });
  const all = (await msgs(m1, L, '?limit=100')).json.messages;
  check('HTML/script được lưu và trả lại nguyên văn dạng text', all.at(-1).body === xss);
  check('SQL injection: dấu nháy lưu nguyên văn', (await send(m1, L, { body: "'; DROP TABLE mentor_message; --" })).status === 201 && (await msgs(m1, L, '?limit=100')).json.messages.at(-1).body === "'; DROP TABLE mentor_message; --");

  // ---- Images
  const imgOnly = await send(m1, L, { image: PNG1 });
  check('Gửi chỉ có ảnh (không chữ): 201, image = true, body rỗng', imgOnly.status === 201 && imgOnly.json?.image === true && imgOnly.json?.body === '', JSON.stringify(imgOnly.json));
  const imgText = await send(s1, L, { body: 'Ảnh bài làm của em', image: JPG1 });
  check('Gửi chữ kèm ảnh JPEG: 201', imgText.status === 201 && imgText.json?.image === true && imgText.json?.body === 'Ảnh bài làm của em', JSON.stringify(imgText.json));
  const big = await send(m1, L, { image: dataUrl('png', padded(PNG_HEAD, 2 * 1024 * 1024)) });
  check('Ảnh đúng 2 MB: được nhận', big.status === 201, `${big.status} ${big.json?.message}`);
  const got = await getImage(s1, L, imgOnly.json.id);
  check('Bên kia tải được ảnh: 200, đúng loại và đúng từng byte', got.status === 200 && got.headers.get('content-type') === 'image/png' && got.bytes.equals(Buffer.from(PNG1.split(',')[1], 'base64')), `${got.status} ${got.headers.get('content-type')}`);
  check('Người gửi tải lại được ảnh của mình', (await getImage(m1, L, imgOnly.json.id)).status === 200);
  check('Ảnh có header chống đoán loại (nosniff) và CSP sandbox', got.headers.get('x-content-type-options') === 'nosniff' && /sandbox/.test(got.headers.get('content-security-policy') ?? ''));
  check('Ảnh chỉ cache riêng tư (private)', /private/.test(got.headers.get('cache-control') ?? ''));
  const listed = await msgs(m1, L, '?limit=100');
  check('Danh sách tin có cờ image, không chứa dữ liệu ảnh', listed.json.messages.filter((m) => m.image).length === 3 && !JSON.stringify(listed.json).includes(PNG1.split(',')[1]) && !JSON.stringify(listed.json).includes('base64'));
  check('Danh sách thread: tin cuối có cờ image', (await call('GET', 'chat/threads', m1.cookie)).json[0].last.image === true);
  for (const [who, u] of [['học viên khác', s2], ['mentor khác', m2]]) check(`${who} tải ảnh của thread người khác: 404`, (await getImage(u, L, imgOnly.json.id)).status === 404);
  check('Chưa đăng nhập tải ảnh: 401', (await getImage({}, L, imgOnly.json.id)).status === 401);
  const textMsg = (await msgs(m1, L, '?limit=100')).json.messages.find((m) => !m.image);
  check('Tin không có ảnh: tải ảnh trả 404', (await getImage(m1, L, textMsg.id)).status === 404);
  for (const id of ['abc', '1;DROP', '99999999999999999999']) check(`messageId lạ (${id}): 404, không 500`, (await getImage(m1, L, id)).status === 404);
  const badImg = {
    SVG: dataUrl('svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),
    GIF: dataUrl('gif', Buffer.from('GIF89a......')),
    'HTML giả PNG': dataUrl('png', Buffer.from('<script>alert(1)</script>')),
    'PNG khai là JPEG': dataUrl('jpeg', [...PNG_HEAD, 0, 0, 0, 0]),
    'ảnh quá 2 MB': dataUrl('png', padded(PNG_HEAD, 2 * 1024 * 1024 + 1)),
    'base64 hỏng': 'data:image/png;base64,"><b>',
    'đường dẫn ngoài': 'https://example.test/a.png',
    số: 5,
    'đối tượng': { a: 1 },
  };
  for (const [name, image] of Object.entries(badImg)) check(`Từ chối ảnh ${name} (400)`, (await send(m1, L, { body: 'x', image })).status === 400);
  check('Chuỗi rỗng ở trường image và không có chữ: 400', (await send(m1, L, { image: '' })).status === 400);
  check('Ảnh đúng 1 byte sau header: 400 (không phải ảnh thật)', (await send(m1, L, { image: 'data:image/png;base64,AA==' })).status === 400);

  // ---- Pagination (keyset by id)
  const p1 = (await msgs(m1, L, '?limit=3')).json;
  const p2 = (await msgs(m1, L, `?limit=3&before=${p1.messages[0].id}`)).json;
  check('Trang đầu có 3 tin mới nhất, theo thứ tự cũ → mới, còn trang sau', p1.messages.length === 3 && p1.hasMore === true && Number(p1.messages[0].id) < Number(p1.messages[2].id) && p1.messages[2].id === (await msgs(m1, L, '?limit=100')).json.messages.at(-1).id);
  check('Trang sau nối đúng, không trùng tin', p2.messages.length === 3 && Number(p2.messages.at(-1).id) < Number(p1.messages[0].id));
  check('before không hợp lệ bị bỏ qua (không 500)', (await msgs(m1, L, '?before=1;DROP')).status === 200);
  check('limit quá lớn bị chặn ở 100', (await msgs(m1, L, '?limit=100000')).status === 200);

  // ---- Notifications: one unread per thread, no message text anywhere
  await call('POST', `chat/${L}/read`, s1.cookie);
  await call('POST', `chat/${L}/read`, m1.cookie);
  await call('POST', 'notifications/read-all', s1.cookie);
  await send(m1, L, { body: `${SECRET} tin một` });
  await send(m1, L, { body: `${SECRET} tin hai` });
  await send(m1, L, { body: `${SECRET} tin ba` });
  const un = await unreadChat(s1, L);
  check('Nhiều tin liên tiếp chỉ có 1 thông báo chưa đọc cho cả thread', un.length === 1 && un[0].title.includes('Mentor Một'), JSON.stringify(un));
  check('Nội dung tin không có trong thông báo', !JSON.stringify(un).includes(SECRET));
  check('Nội dung tin không có trong hộp thư email', psql(`SELECT COUNT(*) FROM email_outbox WHERE body LIKE '%${SECRET}%' OR subject LIKE '%${SECRET}%'`) === '0');
  check('Nội dung tin không có trong bảng notification', psql(`SELECT COUNT(*) FROM notification WHERE body LIKE '%${SECRET}%' OR title LIKE '%${SECRET}%'`) === '0');
  await call('POST', `chat/${L}/read`, s1.cookie);
  check('Đọc thread cũng đánh dấu đã đọc thông báo', (await unreadChat(s1, L)).length === 0);
  await send(m1, L, { body: 'Tin sau khi đã đọc' });
  const re = await unreadChat(s1, L);
  check('Có tin mới sau khi đã đọc: thông báo được mở lại (vẫn 1 dòng chưa đọc)', re.length === 1);
  check('Email chat tối đa 1/giờ cho mỗi thread', Number(psql(`SELECT COUNT(*) FROM email_outbox WHERE user_id = '${s1.id}' AND subject LIKE '%Tin nhắn mới%'`)) === 1);

  // ---- Revoke: the mentor loses access, the student keeps the history
  await call('POST', `mentor-links/${L}/decision`, s1.cookie, { decision: 'revoked' });
  check('Sau khi thu hồi: mentor không đọc được (404)', (await msgs(m1, L)).status === 404);
  check('Sau khi thu hồi: mentor không gửi được (404)', (await send(m1, L, { body: 'còn đó không?' })).status === 404);
  check('Sau khi thu hồi: mentor không còn thấy thread trong danh sách', (await call('GET', 'chat/threads', m1.cookie)).json.length === 0);
  const hist = await msgs(s1, L, '?limit=100');
  check('Sau khi thu hồi: học viên vẫn đọc được lịch sử, canSend = false', hist.status === 200 && hist.json.messages.length > 5 && hist.json.thread.canSend === false && hist.json.thread.status === 'revoked');
  const rs = await send(s1, L, { body: 'em gửi thêm' });
  check('Sau khi thu hồi: mentor không tải được ảnh cũ (404)', (await getImage(m1, L, imgOnly.json.id)).status === 404);
  check('Sau khi thu hồi: học viên vẫn tải được ảnh cũ (200)', (await getImage(s1, L, imgOnly.json.id)).status === 200);
  check('Sau khi thu hồi: học viên không gửi được ảnh (400)', (await send(s1, L, { image: PNG1 })).status === 400);
  check('Sau khi thu hồi: học viên vẫn thấy cờ image trong lịch sử', hist.json.messages.some((m) => m.image));
  check('Sau khi thu hồi: học viên không gửi được (400)', rs.status === 400);
  const ths = (await call('GET', 'chat/threads', s1.cookie)).json;
  check('Sau khi thu hồi: học viên vẫn thấy thread có lịch sử, canSend = false', ths.length === 1 && ths[0].canSend === false && ths[0].status === 'revoked');
  check('Học viên khác vẫn không đọc được thread đã thu hồi (404)', (await msgs(s2, L)).status === 404);

  // ---- A revoked link with no messages is not listed, and a declined link has no thread
  const Lempty = await link(m2, s2, emails.s2, 'accepted');
  await call('POST', `mentor-links/${Lempty}/decision`, s2.cookie, { decision: 'revoked' });
  check('Link đã thu hồi mà chưa có tin nào: không hiện trong danh sách', (await call('GET', 'chat/threads', s2.cookie)).json.length === 0);
  const Ld = await link(m3, s3, emails.s3, 'declined');
  check('Link bị từ chối: không có thread (404 cho cả hai)', (await msgs(m3, Ld)).status === 404 && (await msgs(s3, Ld)).status === 404);

  // ---- An image id from another thread is not served through this thread's route
  const L3pre = await link(m3, s3, emails.s3, 'accepted');
  check('Ảnh của thread khác không tải được qua thread của mình (404)', (await getImage(m3, L3pre, imgOnly.json.id)).status === 404);
  await call('POST', `mentor-links/${L3pre}/decision`, s3.cookie, { decision: 'revoked' });

  // ---- Image rate limit: 10 images per minute per sender (fresh pair), text is still allowed
  const L4 = await link(m4, s4, emails.s4, 'accepted');
  let imgOk = 0;
  let imgLimited = false;
  for (let i = 0; i < 15; i++) {
    const r = await send(m4, L4, { image: PNG1 });
    if (r.status === 201) imgOk++;
    else {
      imgLimited = r.status === 400 && /ảnh quá nhanh/.test(r.json?.message ?? '');
      break;
    }
  }
  check('Giới hạn 10 ảnh/phút: ảnh thứ 11 bị từ chối', imgLimited && imgOk === 10, `ok=${imgOk} limited=${imgLimited}`);
  check('Hết lượt gửi ảnh vẫn gửi được chữ', (await send(m4, L4, { body: 'chữ thì vẫn được' })).status === 201);

  // ---- Rate limit: 30 messages per minute per sender (sent by a fresh mentor linked to a fresh student)
  const L3 = await link(m3, s3, emails.s3, 'accepted');
  let ok = 0;
  let limited = false;
  for (let i = 0; i < 40; i++) {
    const r = await send(m3, L3, { body: `n${i}` });
    if (r.status === 201) ok++;
    else {
      limited = r.status === 400 && /quá nhanh/.test(r.json?.message ?? '');
      break;
    }
  }
  check('Giới hạn 30 tin/phút: tin thứ 31 bị từ chối', limited && ok === 30, `ok=${ok} limited=${limited}`);
  check('Giới hạn tính theo người gửi: bên kia vẫn gửi được', (await send(s3, L3, { body: 'em vẫn nhắn được' })).status === 201);
} catch (e) {
  check('Chạy hết kịch bản', false, String(e));
} finally {
  const list = Object.values(emails).map((e) => `'${e}'`).join(',');
  let left = '?';
  try {
    left = psql(`DELETE FROM app_user WHERE email IN (${list})`, `SELECT COUNT(*) FROM app_user WHERE email IN (${list})`).split('\n').pop();
  } catch (e) {
    left = String(e);
  }
  check('Xoá tài khoản (có tin nhắn, link, thông báo) không lỗi khoá ngoại và đã dọn sạch', left === '0', left);
  check('Không còn tin nhắn mồ côi', psql(`SELECT COUNT(*) FROM mentor_message WHERE link_id NOT IN (SELECT id FROM mentor_link)`) === '0');
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}
