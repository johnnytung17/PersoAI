// Grades a SQL exercise by comparing result sets, not by AI (BR-13, HND-03).
// Rule: same number of columns; values compared by position (column names and aliases are ignored);
// rows compared as a multiset unless the exercise needs an order (ORDER BY), where the sequence must match too.

export type ResultSet = { columns: string[]; rows: unknown[][] };

export type GradeDiff = {
  missingRows: number; // rows of the answer that the student's result lacks
  extraRows: number; // rows the student returned that the answer does not have
  wrongColumns: number; // difference in number of columns
  orderWrong: boolean; // same rows but in the wrong order (only when the order matters)
};

export type Grade = { passed: boolean; diff: GradeDiff; missingExamples: string[][] };

/** One canonical text per value so 8.5, "8.50" and 8.5000 compare equal and NULL differs from the string "NULL". */
export function canon(v: unknown): string {
  if (v === null || v === undefined) return '\u0000null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') {
    const t = v.trim();
    if (/^-?\d+(\.\d+)?$/.test(t)) return String(Math.round(Number(t) * 1e6) / 1e6);
    return t;
  }
  return JSON.stringify(v);
}

/** Text shown to the student for a cell. */
export function display(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function key(row: unknown[]): string {
  return JSON.stringify(row.map(canon));
}

export function grade(student: ResultSet, answer: ResultSet, orderMatters: boolean): Grade {
  const wrongColumns = Math.abs(student.columns.length - answer.columns.length);
  if (wrongColumns > 0) {
    return {
      passed: false,
      diff: { missingRows: answer.rows.length, extraRows: student.rows.length, wrongColumns, orderWrong: false },
      missingExamples: answer.rows.slice(0, 3).map((r) => r.map(display)),
    };
  }
  const counts = new Map<string, number>();
  for (const r of answer.rows) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
  let extraRows = 0;
  for (const r of student.rows) {
    const k = key(r);
    const left = counts.get(k) ?? 0;
    if (left > 0) counts.set(k, left - 1);
    else extraRows++;
  }
  const missing: string[][] = [];
  let missingRows = 0;
  const pending = new Map(counts);
  for (const r of answer.rows) {
    const k = key(r);
    const left = pending.get(k) ?? 0;
    if (left > 0) {
      pending.set(k, left - 1);
      missingRows++;
      if (missing.length < 3) missing.push(r.map(display));
    }
  }
  let orderWrong = false;
  if (orderMatters && missingRows === 0 && extraRows === 0) {
    orderWrong = student.rows.some((r, i) => key(r) !== key(answer.rows[i]));
  }
  return { passed: missingRows === 0 && extraRows === 0 && !orderWrong, diff: { missingRows, extraRows, wrongColumns: 0, orderWrong }, missingExamples: missing };
}

/** One-line Vietnamese summary of a failed comparison (hint level 1). */
export function describeDiff(d: GradeDiff, studentColumns: number, answerColumns: number): string {
  const parts: string[] = [];
  if (d.wrongColumns > 0) parts.push(`số cột chưa đúng (${studentColumns}/${answerColumns})`);
  else parts.push(`số cột đúng (${answerColumns}/${answerColumns})`);
  if (d.wrongColumns === 0) {
    if (d.missingRows > 0) parts.push(`thiếu ${d.missingRows} dòng so với đáp án`);
    if (d.extraRows > 0) parts.push(`thừa ${d.extraRows} dòng`);
    if (d.orderWrong) parts.push('đủ dòng nhưng sai thứ tự (kiểm tra ORDER BY)');
  }
  return parts.join(' · ');
}
