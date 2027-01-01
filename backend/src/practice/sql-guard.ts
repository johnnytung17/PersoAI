// Checks a student's SQL before it reaches the sandbox (HND-02, HND-09).
// Only a single INSERT / UPDATE / DELETE / SELECT is accepted. This is the first layer; the second is the database itself
// (role sv_sandbox has no DDL rights, 2 s statement timeout, extended protocol = one statement, transaction always rolled back).

export type GuardResult = { ok: true; sql: string; kind: 'select' | 'dml' } | { ok: false; message: string };

const MAX_LENGTH = 4000;

/** Words that never belong in a student query. `set` is only blocked when it starts a statement or follows role/session. */
const BLOCKED_WORDS = [
  'create', 'alter', 'drop', 'truncate', 'copy', 'grant', 'revoke', 'reset', 'show', 'call', 'execute', 'prepare', 'deallocate',
  'listen', 'notify', 'unlisten', 'vacuum', 'analyze', 'cluster', 'reindex', 'lock', 'begin', 'commit', 'rollback', 'savepoint',
  'declare', 'discard', 'load', 'import', 'refresh', 'comment', 'checkpoint', 'security', 'explain',
  'ts_stat', 'ts_rewrite', // run SQL given as a string
  'array_fill', // one short call can ask for gigabytes
  'generate_series', 'repeat', 'lpad', 'rpad', 'dblink', 'current_setting', 'set_config', 'information_schema', 'current_database',
];
const BLOCKED_WORD_RE = new RegExp(`\\b(${BLOCKED_WORDS.join('|')})\\b`);
const BLOCKED_PREFIX_RE = /\b(pg_\w*|lo_\w+|txid_\w+)/; // pg_sleep, pg_read_file, pg_catalog, pg_user, lo_import…
const PADDING_RE = /\bformat\s*\(/; // format('%500000000s', 'x') builds a huge text, like repeat and lpad above
const SQL_RUNNER_RE = /\b\w+_to_xml\w*/; // query_to_xml('select …') runs the string
const SET_ABUSE_RE = /\bset\s+(role|session|local|constraints|transaction)\b/;

function fail(message: string): GuardResult {
  return { ok: false, message };
}

/**
 * Remove comments and string contents, keep the shape. Returns null with a reason when the text uses syntax we do not analyse
 * (block comments, E'…' strings, U& escapes, dollar quoting): those could hide a second statement from a simple scanner.
 */
function scan(sql: string): { code: string } | { error: string } {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      out += ' ';
    } else if (c === '/' && next === '*') {
      return { error: 'Chưa hỗ trợ chú thích /* … */ trong sandbox; dùng -- cho chú thích.' };
    } else if (c === '$') {
      return { error: 'Không dùng ký tự $ (chuỗi dollar-quoting) trong sandbox.' };
    } else if ((c === 'u' || c === 'U') && next === '&' && (sql[i + 2] === '"' || sql[i + 2] === "'")) {
      // U&"pg\005Fsleep" spells a blocked name with escapes the checks below cannot see.
      return { error: "Không dùng cú pháp U&'…' hoặc U&\"…\" trong sandbox." };
    } else if (c === "'") {
      const prev = sql[i - 1];
      if ((prev === 'e' || prev === 'E') && !/[\w]/.test(sql[i - 2] ?? ' ')) return { error: "Không dùng chuỗi kiểu E'…' trong sandbox." };
      i++;
      for (;;) {
        if (i >= sql.length) return { error: 'Chuỗi ký tự chưa được đóng dấu nháy đơn.' };
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i++;
      }
      out += "''";
    } else if (c === '"') {
      i++;
      let ident = '';
      for (;;) {
        if (i >= sql.length) return { error: 'Tên có dấu nháy kép chưa được đóng.' };
        if (sql[i] === '"' && sql[i + 1] === '"') {
          ident += '"';
          i += 2;
        } else if (sql[i] === '"') break;
        else ident += sql[i++];
      }
      out += ` ${ident} `; // keep the name so "pg_sleep"(1) is still caught
    } else {
      out += c;
    }
    i++;
  }
  return { code: out };
}

export function checkSql(raw: unknown): GuardResult {
  if (typeof raw !== 'string') return fail('Chưa có câu lệnh.');
  if (raw.length > MAX_LENGTH) return fail(`Câu lệnh dài quá ${MAX_LENGTH} ký tự.`);
  const scanned = scan(raw);
  if ('error' in scanned) return fail(scanned.error);
  let code = scanned.code.toLowerCase().trim();
  while (code.endsWith(';')) code = code.slice(0, -1).trim();
  if (!code) return fail('Chưa có câu lệnh.');
  const semi = code.indexOf(';');
  if (semi >= 0) return fail(`Chỉ được chạy một câu lệnh mỗi lần (gặp “;” ở ký tự ${semi + 1}).`);

  const first = /^[a-z_]+/.exec(code)?.[0] ?? '';
  if (!['select', 'insert', 'update', 'delete', 'with'].includes(first) && !(first === '' && code.startsWith('('))) {
    return fail(first ? `Lệnh “${first.toUpperCase()}” không được phép; sandbox chỉ nhận SELECT, INSERT, UPDATE, DELETE.` : 'Chỉ chấp nhận SELECT, INSERT, UPDATE hoặc DELETE.');
  }
  const bad = BLOCKED_WORD_RE.exec(code) ?? BLOCKED_PREFIX_RE.exec(code) ?? PADDING_RE.exec(code) ?? SQL_RUNNER_RE.exec(code) ?? SET_ABUSE_RE.exec(code);
  if (bad) return fail(`“${bad[0].replace(/\s*\($/, '').toUpperCase()}” không được phép trong sandbox.`);

  const isQuery = first === 'select' || first === 'with' || first === '';
  if (isQuery) {
    // A query must not change data: no data-modifying CTE, no SELECT … INTO (creates a table).
    const mod = /\b(insert|update|delete|merge)\b/.exec(code);
    if (mod) return fail(`Câu truy vấn không được chứa ${mod[0].toUpperCase()}; hãy chạy lệnh đó riêng.`);
    if (/\binto\b/.test(code)) return fail('SELECT … INTO tạo bảng mới nên không được phép.');
    if (/\bfor\s+(update|share|no\s+key|key)\b/.test(code)) return fail('Khoá dòng (FOR UPDATE/SHARE) không được phép.');
  }
  // Drop the trailing ";" (and any "-- comment" after it) so the text can be wrapped as a sub-query.
  return { ok: true, sql: raw.trim().replace(/;(?:\s|--[^\n]*)*$/, ''), kind: isQuery ? 'select' : 'dml' };
}
