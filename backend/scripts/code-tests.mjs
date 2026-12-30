// Programming practice tests (Python, Java, C++) against a running backend with Docker and the three images.
// Run: node scripts/code-tests.mjs   (API, DB_NAME as in practice-tests.mjs; LLM=1 also calls the AI review once)
// It registers a throwaway account and deletes it at the end.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = process.env.API || 'http://localhost:4000';
const DB_NAME = process.env.DB_NAME || 'persoai';
const EMAIL = `code-test-${Date.now()}@example.test`;
const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('../../tests/fixtures/code-exercises.json', import.meta.url)), 'utf8'));
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', DB_NAME, '-At', '-c', sql], { encoding: 'utf8' }).trim();

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  if (!ok) console.log(`FAIL  ${name}  — ${detail}`);
}
let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${API}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('persoai_session='));
  if (set) cookie = set.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
}

const JAVA_EVEN = `import java.util.*;
public class Main { public static void main(String[] a) { Scanner in = new Scanner(System.in); int c = 0; while (in.hasNextInt()) if (in.nextInt() % 2 == 0) c++; System.out.println(c); } }`;
const CPP_EVEN = `#include <iostream>
int main() { long x; int c = 0; while (std::cin >> x) if (x % 2 == 0) c++; std::cout << c << "\\n"; }`;

async function main() {
  check('Chưa đăng nhập → 401', (await call('GET', '/practice/code/exercises')).status === 401);
  const reg = await call('POST', '/auth/register', { email: EMAIL, password: 'matkhau-thu-123', displayName: 'Code test', consent: true });
  const uid = reg.json.user.id;
  try {
    check('Môn CSDL mặc định thực hành SQL', (await call('GET', '/practice/setting?course=csdl')).json.language === 'sql');
    check('Đổi sang Python', (await call('PUT', '/practice/setting', { courseId: 'csdl', language: 'python' })).json.language === 'python');
    check('Ngôn ngữ lạ bị từ chối', (await call('PUT', '/practice/setting', { courseId: 'csdl', language: 'ruby' })).status === 400);
    check('Môn không tồn tại → 404', (await call('PUT', '/practice/setting', { courseId: 'nope', language: 'python' })).status === 404);

    for (const [name, language] of [['Python cơ bản', 'python'], ['Lập trình C++', 'cpp'], ['Java nâng cao', 'java'], ['Hệ quản trị cơ sở dữ liệu', 'sql'], ['JavaScript', 'none'], ['Toán rời rạc', 'none']]) {
      const made = await call('POST', '/courses', { name });
      const id = made.json?.id ?? made.json?.course?.id;
      const got = (await call('GET', `/practice/setting?course=${id}`)).json.language;
      check(`Tên môn "${name}" → ${language}`, !!id && got === language, `${made.status} ${id} ${got}`);
    }

    const goal = psql(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', 'csdl', 'Thử', '2026-12-31', 'high') RETURNING id`);
    const plan = psql(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '2026-11-16', 120) RETURNING id`);
    const task = Number(psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${plan}, '2026-11-16', 45, 'Luyện vòng lặp', 'Nộp bài', 'Đạt') RETURNING id`));
    const list = await call('GET', `/practice/code/exercises?task=${task}`);
    check('Nhiệm vụ được 3 bài, bài vòng lặp đứng đầu', list.json.taskId === task && list.json.exercises.length === 3 && list.json.exercises[0].title === 'Đếm số chẵn', JSON.stringify(list.json.exercises?.map((e) => e.title)));
    check('Chỉ lộ 2 ví dụ, không lộ lời giải', list.json.exercises[0].examples.length === 2 && !JSON.stringify(list.json).includes('reference') && !JSON.stringify(list.json).includes('0 -2 -3'));

    const ids = Object.fromEntries(psql("SELECT code || '=' || id FROM code_exercise").split('\n').map((l) => l.split('=')));
    for (const e of fixture.exercises) {
      const r = await call('POST', '/practice/code/submit', { exerciseId: Number(ids[e.code]), taskId: task, language: 'python', source: e.reference });
      check(`Lời giải mẫu đạt: ${e.code}`, r.json?.passed === true, JSON.stringify(r.json).slice(0, 300));
    }
    const even = Number(ids['code-even']);
    for (const [language, source] of [['java', JAVA_EVEN], ['cpp', CPP_EVEN]]) {
      const r = await call('POST', '/practice/code/submit', { exerciseId: even, language, source });
      check(`${language}: lời giải đúng đạt`, r.json?.passed === true, JSON.stringify(r.json).slice(0, 300));
      const bad = await call('POST', '/practice/code/run', { exerciseId: even, language, source: 'this is not code' });
      check(`${language}: lỗi biên dịch được báo`, typeof bad.json?.compileError === 'string' && bad.json.compileError.length > 0, JSON.stringify(bad.json).slice(0, 200));
    }
    const wrong = await call('POST', '/practice/code/submit', { exerciseId: even, language: 'python', source: 'print(2)' });
    check('Sai thì chưa đạt, bộ ẩn không lộ dữ liệu', wrong.json.passed === false && wrong.json.tests.slice(2).every((t) => t.hidden && !('expected' in t) && !('stdin' in t)), JSON.stringify(wrong.json).slice(0, 300));
    check('Đã đạt thì nộp sai không mất "Đạt"', (await call('GET', `/practice/code/exercises?task=${task}`)).json.exercises[0].status === 'Đạt');

    const run = (source, stdin = '', language = 'python') => call('POST', '/practice/code/run', { exerciseId: even, language, source, stdin });
    check('Đọc được dữ liệu vào', (await run('print(input()[::-1])', 'abc')).json.stdout === 'cba\n');
    const loop = await run('while True: pass');
    check('Vòng lặp vô hạn bị dừng', loop.json.status === 'timeout' && loop.json.ms < 8000, JSON.stringify(loop.json));
    check('Không có mạng', (await run("import socket; socket.create_connection(('1.1.1.1', 80), 1)")).json.status === 'error');
    check('Không chạy bằng root', (await run('import os; print(os.getuid())')).json.stdout.trim() === '65534');
    check('Không ghi được ra ngoài thư mục làm việc', (await run("open('/etc/x','w')")).json.status === 'error');
    check('Dùng quá bộ nhớ bị dừng', (await run('x = bytearray(600_000_000); print(len(x))')).json.status === 'error');
    check('In quá nhiều bị cắt', (await run("print('a' * 10_000_000)")).json.status === 'output');
    const forks = await run('import os\nfor i in range(500):\n    try:\n        if os.fork() == 0:\n            import time; time.sleep(30)\n    except OSError:\n        print("limit"); break');
    check('Giới hạn số tiến trình', forks.json.stdout?.includes('limit') || forks.json.status !== 'ok', JSON.stringify(forks.json).slice(0, 200));
    check('Không để lại container', execFileSync('docker', ['ps', '-aq', '--filter', 'name=persoai-run-'], { encoding: 'utf8' }).trim() === '');

    const hint = await call('POST', '/practice/code/hint', { exerciseId: even });
    check('Có gợi ý', hint.json.text.length > 10);
    check('Tải dữ liệu tài khoản có phần code', (await call('GET', '/account/export')).json?.codeExercises?.length > 0 || (await call('GET', '/account/export')).status === 404);
    if (process.env.LLM === '1') {
      const review = await call('POST', '/practice/code/review', { exerciseId: even, language: 'python', source: 'print(2)' });
      check('AI nhận xét trả lời', review.status === 200 && review.json.summary.length > 0, JSON.stringify(review.json).slice(0, 300));
      console.log('AI:', JSON.stringify(review.json).slice(0, 600));
    }
  } finally {
    psql(`DELETE FROM app_user WHERE email = '${EMAIL}'`);
  }
  console.log(`Tổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
