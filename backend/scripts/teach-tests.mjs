// "Teach it back" API tests: input limits, permissions, out-of-material results, daily limit. No model calls:
// the script runs its own stand-in for ai-service on port 5399.
// Run:  start the backend with PY_URL=http://127.0.0.1:5399, then  API=http://127.0.0.1:4300 node scripts/teach-tests.mjs
// PGDATABASE (default persoai) must be the database that backend uses; PostgreSQL in Docker `persoai-postgres`.
// It registers two throwaway accounts (teach-test-*@example.test) and deletes them and their data at the end.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const API = process.env.API || 'http://localhost:4000';
const DB = process.env.PGDATABASE || 'persoai';
const FAKE_PORT = Number(process.env.FAKE_PORT) || 5399;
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
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', DB, '-At', '-c', sql], { encoding: 'utf8' }).trim();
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
      if (set) cookie = set.split(';')[0];
      return { status: res.status, json: await res.json().catch(() => null) };
    },
  };
}

/* ---------------- stand-in for ai-service ---------------- */
const calls = [];
const llm = { model: 'fake', tokensIn: 1, tokensOut: 1, costUsd: 0 };
const fake = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', async () => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const body = raw ? JSON.parse(raw) : {};
    if (req.url === '/study/outline') {
      calls.push({ url: req.url, body });
      return send(200, { topics: [{ name: 'Chủ đề tách ra', chunks: ['x.2.1'] }], llm });
    }
    if (req.url !== '/study/teach') return send(404, {});
    calls.push({ url: req.url, body });
    if (body.essay.includes('HET-HAN-MUC')) return send(429, { detail: { code: 'budget_exceeded', message: 'Tạm hết hạn mức LLM.' } });
    if (body.essay.includes('CHAM')) await new Promise((r) => setTimeout(r, 1500));
    if (body.essay.includes('NGOAI-TAI-LIEU')) return send(200, { covered: false, correct: [], wrong: [], missing: [], unchecked: ['một ý ngoài tài liệu'], llm });
    const source = { doc: `teach-${STAMP}.pdf`, pages: 'tr.1–3', page: 2, section: '', chunk: 'x.1.1', quote: 'đoạn trích nguyên văn từ tài liệu' };
    send(200, { covered: true, correct: [{ said: 'the student wrote this and it is correct', remark: '', source }], wrong: [], missing: [{ point: 'Một ý thiếu', source }], unchecked: [], llm });
  });
});

const essay = (mark = '') => `Khoá chính là thuộc tính xác định duy nhất mỗi bộ trong quan hệ. ${mark}`;
const teachCalls = () => calls.filter((c) => c.url === '/study/teach').length;

async function main() {
  await new Promise((r) => fake.listen(FAKE_PORT, '127.0.0.1', r));
  const a = client();
  const b = client();
  const anon = client();
  const uids = [];
  for (const [c, who] of [[a, 'a'], [b, 'b']]) {
    const r = await c.call('POST', '/auth/register', { email: `teach-test-${STAMP}-${who}@example.test`, password: PASSWORD, displayName: `Thử ${who}`, consent: true });
    if (r.status !== 201) throw new Error(`Không tạo được tài khoản thử (${r.status}); dừng.`);
    uids.push(r.json.user.id);
  }
  const [uidA, uidB] = uids;
  try {
    await body(a, b, anon, uidA, uidB);
  } finally {
    psql(`DELETE FROM app_user WHERE email LIKE 'teach-test-${STAMP}-%@example.test'`);
    check('Đã xoá tài khoản thử', psql(`SELECT COUNT(*) FROM app_user WHERE email LIKE 'teach-test-${STAMP}-%'`) === '0');
    fake.close();
  }
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  mkdirSync(root('docs'), { recursive: true });
  writeFileSync(root('docs/teach-tests.log'), [`Teach-back tests — ${new Date().toISOString()} — ${API}`, ...out, '', `Tổng: ${pass} đạt, ${fail} lỗi.`].join('\n'));
  process.exitCode = fail ? 1 : 0;
}

async function body(a, b, anon, uidA, uidB) {
  const doc = (uid, name, kind = 'course') => Number(psql(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${uid}', 'csdl', '${name}', '${kind}', 'indexed') RETURNING id`));
  const topic = (uid, name, docId, chunk) => {
    const id = Number(psql(`INSERT INTO topic (course_id, owner_id, name, source) VALUES ('csdl', '${uid}', '${name}', 'generated') RETURNING id`));
    psql(`INSERT INTO topic_source (user_id, topic_id, document_id, chunk_ids) VALUES ('${uid}', ${id}, ${docId}, ARRAY['${chunk}'])`);
    return id;
  };
  const docA = doc(uidA, `teach-${STAMP}.pdf`);
  const docA2 = doc(uidA, `teach-${STAMP}-2.pdf`);
  const own = doc(uidA, `teach-${STAMP}-bailam.pdf`, 'own_work');
  const topicA = topic(uidA, 'Khoá chính thử', docA, 'x.1.1');
  const ownTopic = topic(uidA, 'Chủ đề từ bài làm', own, 'x.3.1');
  const courseB = `teach-${STAMP}`;
  psql(`INSERT INTO course (id, code, name, owner_id) VALUES ('${courseB}', 'THU101', 'Môn riêng của B', '${uidB}')`);

  const run = (c, over = {}) => c.call('POST', '/teach-back/check', { course: 'csdl', topicId: topicA, essay: essay(), ...over });

  // Signed out
  for (const [m, p, payload] of [['GET', '/teach-back/options'], ['POST', '/teach-back/topics', {}], ['POST', '/teach-back/check', {}]]) {
    const r = await anon.call(m, p, payload);
    check(`Chưa đăng nhập: ${m} ${p} trả 401`, r.status === 401, `status ${r.status}`);
  }

  // Options
  let r = await a.call('GET', '/teach-back/options?course=csdl');
  check('Options: thấy chủ đề của mình', r.status === 200 && r.json.topics.some((t) => t.id === topicA), `status ${r.status}`);
  check('Options: không lấy chủ đề từ bài làm của mình', r.json.topics.every((t) => t.id !== ownTopic));
  check('Options: quota 0/5, giới hạn 20–2000', r.json.quota.used === 0 && r.json.quota.max === 5 && r.json.limits.min === 20 && r.json.limits.max === 2000);
  r = await b.call('GET', '/teach-back/options?course=csdl');
  check('B không thấy chủ đề hay tài liệu của A', r.status === 200 && r.json.topics.every((t) => t.id !== topicA) && r.json.documents.every((d) => d.id !== docA));

  // Input limits (none of these may reach the model)
  const bad = [
    ['bài quá ngắn', { essay: 'ngắn quá' }],
    ['bài toàn khoảng trắng', { essay: ' '.repeat(100) }],
    ['bài dài 2001 ký tự', { essay: 'a'.repeat(2001) }],
    ['bài không phải chuỗi', { essay: ['x'.repeat(50)] }],
    ['thiếu chủ đề', { topicId: undefined }],
    ['chủ đề không phải số', { topicId: 'abc' }],
  ];
  for (const [name, over] of bad) {
    r = await run(a, over);
    check(`Từ chối ${name} (400)`, r.status === 400, `status ${r.status}`);
  }

  // Permissions
  r = await run(b);
  check('B dùng chủ đề của A → 404', r.status === 404, `status ${r.status}`);
  r = await run(a, { course: courseB });
  check('A dùng môn riêng của B → 404', r.status === 404, `status ${r.status}`);
  r = await run(a, { topicId: ownTopic });
  check('Chủ đề chỉ có ở bài làm của mình → 404', r.status === 404, `status ${r.status}`);
  r = await b.call('POST', '/teach-back/topics', { course: 'csdl', documentId: docA2 });
  check('B chia chủ đề tài liệu của A → 404', r.status === 404, `status ${r.status}`);
  r = await a.call('POST', '/teach-back/topics', { course: 'csdl', documentId: own });
  check('Chia chủ đề từ bài làm của mình → 404', r.status === 404, `status ${r.status}`);
  check('Các yêu cầu bị từ chối không gọi AI', calls.length === 0, `${calls.length} lần`);

  // Splitting a document into topics
  r = await a.call('POST', '/teach-back/topics', { course: 'csdl', documentId: docA2 });
  check('Chia chủ đề tài liệu chưa chia', r.status === 200 && r.json.topics.some((t) => t.name === 'Chủ đề tách ra'), `status ${r.status}`);
  await a.call('POST', '/teach-back/topics', { course: 'csdl', documentId: docA2 });
  check('Chia lại không gọi AI lần nữa', calls.filter((c) => c.url === '/study/outline').length === 1);

  // A normal check
  r = await run(a, { essay: `  ${essay()}  `, owner: uidB, chunks: ['hack'] });
  const sent = calls.at(-1).body;
  check('Nhận xét trả 200 với ý đúng và ý thiếu', r.status === 200 && r.json.covered === true && r.json.correct.length === 1 && r.json.missing.length === 1, `status ${r.status}`);
  check('AI nhận đúng người, chủ đề, đoạn của chủ đề (bỏ qua trường gửi thêm)', sent.owner === uidA && sent.topic === 'Khoá chính thử' && JSON.stringify(sent.chunks) === '["x.1.1"]' && sent.essay === essay().trim());
  check('Nguồn có documentId của tài liệu', r.json.correct[0].source.documentId === docA && r.json.missing[0].source.documentId === docA);
  check('Lời của sinh viên trả lại nguyên văn', r.json.correct[0].said === 'the student wrote this and it is correct');
  check('Chuỗi ngày học tính bài giảng là đã học hôm nay', (await a.call('GET', '/streak')).json.studiedToday === true);
  check('Quota tăng 1, ghi llm_call_log', r.json.quota.used === 1 && psql(`SELECT COUNT(*) FROM llm_call_log WHERE user_id = '${uidA}' AND purpose = 'teach_back'`) === '1');

  // Outside the material
  r = await run(a, { essay: essay('NGOAI-TAI-LIEU') });
  check('Ngoài tài liệu: covered=false, không chấm đúng/sai/thiếu', r.status === 200 && r.json.covered === false && !r.json.correct.length && !r.json.wrong.length && !r.json.missing.length && r.json.unchecked.length === 1);

  // LLM budget reached
  r = await run(a, { essay: essay('HET-HAN-MUC') });
  check('Hết hạn mức LLM → 429, không tính lượt', r.status === 429 && (await a.call('GET', '/teach-back/options?course=csdl')).json.quota.used === 2);

  // Two at once
  const before = teachCalls();
  const both = await Promise.all([run(a, { essay: essay('CHAM') }), new Promise((ok) => setTimeout(ok, 500)).then(() => run(a))]);
  check('Gửi chồng: cái thứ hai bị 409, AI chỉ được gọi 1 lần', both[0].status === 200 && both[1].status === 409 && teachCalls() === before + 1, both.map((x) => x.status).join('/'));

  // Daily limit
  await run(a);
  r = await run(a);
  check('Lượt thứ 5 vẫn được', r.status === 200 && r.json.quota.used === 5, `status ${r.status}`);
  const atLimit = teachCalls();
  r = await run(a);
  check('Lượt thứ 6 bị 429, không gọi AI', r.status === 429 && teachCalls() === atLimit, `status ${r.status}`);
  psql(`UPDATE llm_call_log SET created_at = created_at - interval '25 hours' WHERE user_id = '${uidA}' AND purpose = 'teach_back'`);
  r = await run(a);
  check('Sau 24 giờ lại dùng được', r.status === 200 && r.json.quota.used === 1, `status ${r.status}`);
}

await main();
