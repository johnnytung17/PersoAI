// Invite-only beta: who may create an account. Prints a personal link per email; only a hash of it is stored, so a link
// is shown once. Sending it is up to you.
// Run:  node scripts/beta-invite.mjs add a@example.com b@example.com [--url https://host]   (again = new link, old one stops working)
//       node scripts/beta-invite.mjs list
//       node scripts/beta-invite.mjs remove a@example.com     (does not delete an account already created)
// The link is valid 14 days and once. Environment: DB_CONTAINER, DB (defaults persoai-postgres, persoai).
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const DB = process.env.DB || 'persoai';
const DAYS = 14;

const psql = (sql, vars = {}) =>
  execFileSync(
    'docker',
    ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`]), '-U', 'persoai', '-d', DB, '-At', '-F', '  '],
    { input: sql, encoding: 'utf8' },
  ).trim();

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** https://<this computer>.<tailnet>.ts.net, as Tailscale Funnel serves it. */
function tailscaleUrl() {
  for (const exe of ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']) {
    try {
      const name = JSON.parse(execFileSync(exe, ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).Self?.DNSName;
      if (name) return `https://${name.replace(/\.$/, '')}`;
    } catch {
      /* not installed or not signed in */
    }
  }
  return '';
}

/** BETA_DOMAIN in backend/.env: the own domain the beta is published on (start-prod.ps1 -Beta). */
function domainUrl() {
  try {
    const domain = /^\s*BETA_DOMAIN\s*=\s*([a-z0-9.-]+)\s*$/m.exec(readFileSync(new URL('../.env', import.meta.url), 'utf8'))?.[1];
    return domain ? `https://${domain}` : '';
  } catch {
    return '';
  }
}

const args = process.argv.slice(2);
const at = args.indexOf('--url');
const urlArg = at >= 0 ? args.splice(at, 2)[1] : '';
const [command, ...rest] = args;
const emails = rest.map((e) => e.trim().toLowerCase());
const bad = emails.find((e) => !/^[^\s@,;'"\\]+@[^\s@,;'"\\]+\.[^\s@,;'"\\]+$/.test(e) || e.length > 120);
if (bad !== undefined) fail(`Not an email address: ${bad}`);

if (command === 'add' && emails.length) {
  const url = (urlArg || process.env.PUBLIC_URL || domainUrl() || tailscaleUrl()).replace(/\/+$/, '');
  if (!url) fail('Address unknown: set BETA_DOMAIN in backend/.env, sign in to Tailscale, or pass --url https://...');
  for (const email of emails) {
    const token = randomBytes(24).toString('base64url');
    psql(
      `INSERT INTO beta_invite (email, token_hash, expires_at) VALUES (:'email', :'hash', now() + make_interval(days => ${DAYS}))
       ON CONFLICT (email) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, used_at = NULL;`,
      { email, hash: createHash('sha256').update(`invite:${token}`).digest('hex') },
    );
    console.log(`${email}\n  ${url}/dang-ky?moi=${token}`);
  }
} else if (command === 'list') {
  console.log(
    psql(`SELECT i.email, CASE WHEN u.id IS NOT NULL THEN 'has account' WHEN i.used_at IS NOT NULL THEN 'used'
                                WHEN i.expires_at <= now() THEN 'expired' ELSE 'waiting' END, to_char(i.created_at, 'YYYY-MM-DD')
          FROM beta_invite i LEFT JOIN app_user u ON u.email = i.email ORDER BY i.created_at;`) || 'No invites yet.',
  );
} else if (command === 'remove' && emails.length) {
  for (const email of emails) console.log(`${email}: ${psql(`DELETE FROM beta_invite WHERE email = :'email' RETURNING 'removed';`, { email }) || 'not on the list'}`);
} else {
  fail('Usage: node scripts/beta-invite.mjs add <email...> [--url https://host] | list | remove <email...>');
}
