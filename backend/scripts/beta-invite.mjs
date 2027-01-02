// Invite-only beta: who may create an account. Emails each person an introduction with their personal link and prints the
// link; only a hash of it is stored, so a link is shown once.
// Run:  node scripts/beta-invite.mjs add a@example.com b@example.com [--url https://host] [--no-mail]
//       (again = new link, the old one stops working; --no-mail = print the link only, you send it)
//       Mail needs MAIL_USER and MAIL_PASS in backend/.env and a built backend (npm run build).
//       node scripts/beta-invite.mjs list
//       node scripts/beta-invite.mjs remove a@example.com     (does not delete an account already created)
// The link is valid 3 days and once. Environment: DB_CONTAINER, DB (defaults persoai-postgres, persoai).
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const DB = process.env.DB || 'persoai';
const DAYS = 3;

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

/** The mail settings and transport of the app; null (with the reason) when the link has to be sent by hand. */
function mailer() {
  const require = createRequire(import.meta.url);
  let lib;
  try {
    lib = require('../dist/reminders/mail-config.js');
  } catch {
    return { why: 'backend not built (npm run build)' };
  }
  const { host, port, user, pass, fromName } = lib.mailConfig(lib.mailVars());
  if (!user || !pass) return { why: 'MAIL_USER / MAIL_PASS not set in backend/.env' };
  const local = host === '127.0.0.1' || host === 'localhost';
  const transport = require('nodemailer').createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465 && !local, auth: { user, pass },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  return { transport, from: { name: fromName, address: user }, undeliverable: lib.isUndeliverable };
}

function inviteMail(link) {
  const intro = 'PersoAI là trợ lý học tập cá nhân hoá: lập lộ trình và kế hoạch tuần theo giờ rảnh của bạn, hỏi đáp có trích nguồn từ tài liệu học, và luyện tập sau mỗi buổi.';
  const notes = [
    `Link chỉ dành cho địa chỉ email này, dùng được một lần và có hạn ${DAYS} ngày. Đừng chuyển cho người khác.`,
    'Đây là bản dùng thử của một đồ án sinh viên, chạy trên máy cá nhân nên có lúc không truy cập được. Nội dung do AI tạo có thể sai.',
    'Bạn có thể tải hoặc xoá dữ liệu của mình ở trang Quyền riêng tư.',
  ];
  return {
    subject: '[PersoAI] Mời bạn dùng thử',
    text: `Chào bạn,\n\nBạn được mời dùng thử PersoAI.\n${intro}\n\nTạo tài khoản: ${link}\n\n- ${notes.join('\n- ')}\n`,
    html: `<div style="font:15px/1.6 Arial,sans-serif;color:#1f2937;max-width:520px">
<p>Chào bạn,</p><p><b>Bạn được mời dùng thử PersoAI.</b><br>${intro}</p>
<p><a href="${link}" style="display:inline-block;background:#0056D2;color:#fff;text-decoration:none;font-weight:bold;padding:11px 22px;border-radius:8px">Tạo tài khoản</a></p>
<p style="font-size:13px;color:#6b7280">Nút không bấm được thì mở: <a href="${link}">${link}</a></p>
<ul style="font-size:13px;color:#6b7280;padding-left:18px">${notes.map((n) => `<li>${n}</li>`).join('')}</ul></div>`,
  };
}

const args = process.argv.slice(2);
const noMail = args.includes('--no-mail');
if (noMail) args.splice(args.indexOf('--no-mail'), 1);
const at = args.indexOf('--url');
const urlArg = at >= 0 ? args.splice(at, 2)[1] : '';
const [command, ...rest] = args;
const emails = rest.map((e) => e.trim().toLowerCase());
const bad = emails.find((e) => !/^[^\s@,;'"\\]+@[^\s@,;'"\\]+\.[^\s@,;'"\\]+$/.test(e) || e.length > 120);
if (bad !== undefined) fail(`Not an email address: ${bad}`);

if (command === 'add' && emails.length) {
  const url = (urlArg || process.env.PUBLIC_URL || domainUrl() || tailscaleUrl()).replace(/\/+$/, '');
  if (!url) fail('Address unknown: set BETA_DOMAIN in backend/.env, sign in to Tailscale, or pass --url https://...');
  const mail = noMail ? { why: '--no-mail' } : mailer();
  for (const email of emails) {
    if (psql(`SELECT 1 FROM app_user WHERE email = :'email';`, { email })) {
      console.log(`${email}\n  already has an account: not invited again. They can sign in, or use "Quên mật khẩu".`);
      continue;
    }
    const token = randomBytes(24).toString('base64url');
    psql(
      `INSERT INTO beta_invite (email, token_hash, expires_at) VALUES (:'email', :'hash', now() + make_interval(days => ${DAYS}))
       ON CONFLICT (email) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, used_at = NULL;`,
      { email, hash: createHash('sha256').update(`invite:${token}`).digest('hex') },
    );
    const link = `${url}/dang-ky?moi=${token}`;
    console.log(`${email}\n  ${link}`);
    if (!mail.transport || mail.undeliverable(email)) {
      console.log(`  NOT emailed (${mail.transport ? 'sample address' : mail.why}): send the link yourself.`);
      continue;
    }
    try {
      await mail.transport.sendMail({ from: mail.from, to: email, ...inviteMail(link) });
      console.log('  emailed');
    } catch (e) {
      console.log(`  NOT emailed (${e.code ?? e.message}): send the link yourself.`);
      process.exitCode = 1;
    }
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
  fail('Usage: node scripts/beta-invite.mjs add <email...> [--url https://host] [--no-mail] | list | remove <email...>');
}
