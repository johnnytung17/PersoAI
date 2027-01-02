// A backend that starts on a database without accounts: a new database gets the sample data, one whose accounts were all deleted does not.
// Works in a database of its own (created and dropped here), on port 4127.
// Run: npm run build && node scripts/empty-start-tests.mjs   (PostgreSQL in Docker `persoai-postgres`; DB_CONTAINER + PG_URL for another server)
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const SERVER = process.env.PG_URL || 'postgresql://persoai:persoai@127.0.0.1:5432';
const PORT = Number(process.env.EMPTY_START_TEST_PORT) || 4127;
const DB = `empty_start_${process.pid}`;
const API = `http://127.0.0.1:${PORT}/api`;

let fail = 0;
const check = (name, ok, detail = '') => {
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail}`}`);
};
const pg = (...args) => execFileSync('docker', ['exec', CONTAINER, ...args], { encoding: 'utf8' }).trim();
const sql = (q) => pg('psql', '-q', '-U', 'persoai', '-d', DB, '-Atc', q);

/** Starts the backend, waits up to 15 seconds for its database, runs `fn`, stops it. */
async function withBackend(fn) {
  const env = { ...process.env, DATABASE_URL: `${SERVER}/${DB}`, PORT: String(PORT), PY_URL: 'http://127.0.0.1:5990', MAIL_USER: '', MAIL_PASS: '' };
  const proc = spawn('node', ['dist/main.js'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env, stdio: 'ignore' });
  try {
    let database = 'no answer';
    for (let i = 0; i < 60 && !/: connected/.test(database); i++) {
      await new Promise((r) => setTimeout(r, 250));
      database = await fetch(`${API}/health`).then((r) => r.json()).then((h) => h.database, () => database);
    }
    await fn(database);
  } finally {
    const gone = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await gone;
  }
}

pg('createdb', '-U', 'persoai', DB);
try {
  await withBackend(async (database) => {
    check('new database: connected', /: connected/.test(database), database);
    check('new database: sample accounts loaded', Number(sql('SELECT count(*) FROM app_user')) > 0);
  });
  sql('DELETE FROM app_user');
  await withBackend(async (database) => {
    check('all accounts deleted: connected after a restart', /: connected/.test(database), database);
    check('all accounts deleted: sample accounts do not come back', sql('SELECT count(*) FROM app_user') === '0');
    const body = { email: 'first@example.test', password: 'matkhau-thu-123', displayName: 'First', consent: true };
    const r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    check('all accounts deleted: a new account can sign up', r.ok, String(r.status));
  });
} finally {
  pg('dropdb', '-U', 'persoai', '--force', DB);
}
console.log(fail ? `${fail} failed` : 'All passed');
process.exit(fail ? 1 : 0);
