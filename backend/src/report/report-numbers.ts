// The weekly report is worded by the model; code checks that every count in it matches the snapshot.
import { addDays, ddmm, today } from '../common/dates';
import type { Snapshot } from './report.service';

/** How many tasks of the week are in each state. `unfinished` = not done and not skipped. */
export function taskCounts(s: Pick<Snapshot, 'tasks' | 'total' | 'done' | 'overdue'>) {
  const n = (status: string) => s.tasks.filter((t) => t.status === status).length;
  const skipped = n('skipped');
  return { total: s.total, done: s.done, unfinished: s.total - s.done - skipped, notStarted: n('planned'), inProgress: n('in_progress'), skipped, overdue: s.overdue };
}

/** "một"/"one" are left out: they are mostly articles ("một nhiệm vụ khác"). */
const WORDS: Record<string, number> = { hai: 2, ba: 3, bốn: 4, năm: 5, sáu: 6, bảy: 7, tám: 8, chín: 9, mười: 10, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUM = `(?<![\\p{L}\\d/.,])(\\d+|${Object.keys(WORDS).join('|')})(?:\\s*/\\s*(\\d+))?`;
const TASKS_RE = new RegExp(`${NUM}\\s+(?:nhiệm vụ|(?:[a-z-]+\\s+){0,2}?tasks?)(?!\\p{L})`, 'giu');
const QUESTIONS_RE = new RegExp(`${NUM}\\s+(?:câu|(?:[a-z-]+\\s+){0,2}?questions?)(?!\\p{L})`, 'giu');
const MINUTES_RE = new RegExp(`${NUM}\\s*(?:phút|minutes?|mins?)(?!\\p{L})`, 'giu');
const LOGS_RE = new RegExp(`${NUM}\\s+(?:nhật ký|lần ghi|(?:study )?logs?|log entries)(?!\\p{L})`, 'giu');
const PAIR_RE = /(?<![\d/])(\d+)\s*\/\s*(\d+)(?![\d/])/g;

const value = (word: string) => WORDS[word.toLowerCase()] ?? Number(word);

/**
 * The counts in a text that the snapshot does not support, quoted with the right numbers, for the model to correct; empty
 * when all of them are right. `only: 'questions'` checks question scores alone: a suggestion may name new minutes.
 */
export function wrongNumbers(text: string, s: Snapshot, only?: 'questions'): string[] {
  const out = new Set<string>();
  const c = taskCounts(s);
  // "1 of 6 tasks", "1 trên 6 nhiệm vụ" → "1/6".
  const t = text.normalize('NFC').replace(/(\d+)\s+(?:out of|of|trên|trong)\s+(?:the\s+|your\s+|tổng\s+)?(?:số\s+)?(\d+)/giu, '$1/$2');
  const sum = (f: (q: Snapshot['quiz'][number]) => number) => s.quiz.reduce((a, q) => a + f(q), 0);
  const right = [...s.quiz.map((q) => `${q.correct}/${q.total}`), ...s.exercises.map((e) => `${e.passed}/${e.attempted}`), `${sum((q) => q.correct)}/${sum((q) => q.total)}`];
  const wrong = [...s.quiz.map((q) => `${q.total - q.correct}/${q.total}`), `${sum((q) => q.total - q.correct)}/${sum((q) => q.total)}`];
  const taskPairs = new Set(Object.values(c).map((n) => `${n}/${c.total}`));
  const minutePairs = new Set([`${s.logged}/${s.planned}`, ...s.tasks.map((k) => `${k.logged}/${k.minutes}`), ...(s.daily ?? []).map((d) => `${d.logged}/${d.planned}`), ...(s.roadmap ? [`${s.logged}/${s.roadmap.targetMinutes}`] : [])]);
  const months = new Set([...(s.daily ?? []).map((d) => d.date), ...s.tasks.map((k) => k.date), today()].flatMap((d) => [addDays(d, -7), d, addDays(d, 7)]).map((d) => ddmm(d).slice(3)));
  // "04/11", or "11/04" as some English texts write it.
  const isDate = (a: string, b: string) => a.length === 2 && b.length === 2 && ((months.has(b) && Number(a) <= 31) || (months.has(a) && Number(b) <= 31));

  // One clause at a time: "1 nhiệm vụ đã xong, 5 nhiệm vụ chưa xong" has two counts of different things.
  for (const clause of t.split(/[.;!?](?=\s|$)|,(?!\d)|\s+(?:và|nhưng|trong đó|and|but|while)\s+|[()]/iu)) {
    const has = (re: RegExp) => re.test(clause);
    const pairs = new Set(has(/sai|wrong|incorrect/iu) ? [...right, ...wrong] : right);
    for (const m of clause.matchAll(QUESTIONS_RE)) {
      const n = value(m[1]);
      if (m[2]) {
        if (!pairs.has(`${n}/${Number(m[2])}`)) out.add(`"${m[0]}": không khớp số câu trong dữ liệu`);
        continue;
      }
      const redo = Object.values(s.retest);
      const counts = [...s.quiz.flatMap((q) => [q.correct, q.total, q.total - q.correct]), sum((q) => q.correct), sum((q) => q.total), sum((q) => q.total - q.correct), ...redo];
      const allowed = has(/làm lại|ôn lại|redo|retest/iu) ? [...redo, ...counts.filter(() => has(/sai|wrong|đúng|correct/iu))] : counts;
      if (!allowed.includes(n)) out.add(`"${m[0]}": số câu cần làm lại là ${s.retest.pending}; số câu đúng/tổng theo chủ đề nằm trong "quiz"`);
    }
    // A score without its unit: "GROUP BY làm đúng 1/3".
    for (const m of clause.matchAll(PAIR_RE)) {
      const key = `${Number(m[1])}/${Number(m[2])}`;
      if (!pairs.has(key) && !isDate(m[1], m[2]) && (only || (!taskPairs.has(key) && !minutePairs.has(key)))) out.add(`"${m[0]}": không có tỉ lệ này trong dữ liệu`);
    }
    if (only) continue;
    for (const m of clause.matchAll(TASKS_RE)) {
      const n = value(m[1]);
      const open = /chưa (?:hoàn thành|xong|làm xong)|còn|chờ|unfinished|not (?:done|finished|completed)|remain|left|pending|incomplete/iu;
      const allowed: number[] = [];
      if (has(/chưa (?:bắt đầu|làm(?! xong)|học)|not (?:yet )?started|unstarted/iu)) allowed.push(c.notStarted);
      else if (has(/quá hạn|trễ|overdue|(?<!\p{L})late(?!\p{L})/iu)) allowed.push(c.overdue);
      else if (has(/đang (?:làm|học)|dở|in progress/iu)) allowed.push(c.inProgress);
      else if (has(/bỏ lỡ|bỏ qua|đã lỡ|skipped|missed/iu)) allowed.push(c.skipped, c.overdue);
      // The words "to redo" belong to quiz questions; no task of the week is counted that way.
      else if (has(/ôn lại|làm lại|kiểm tra lại|retest|redo/iu)) allowed.push();
      else if (has(open)) allowed.push(c.unfinished);
      else if (has(/hoàn thành|đã xong|xong|completed|finished|done/iu)) allowed.push(c.done);
      else allowed.push(...Object.values(c));
      if (!allowed.includes(n) || (m[2] && Number(m[2]) !== c.total)) {
        out.add(`"${clause.trim().slice(0, 90)}": cả tuần có ${c.total} nhiệm vụ: ${c.done} xong, ${c.unfinished} chưa xong (${c.notStarted} chưa bắt đầu, ${c.inProgress} đang làm), ${c.skipped} bỏ lỡ, ${c.overdue} quá hạn; ${s.retest.pending} CÂU HỎI cần làm lại, không phải nhiệm vụ`);
      }
    }
    for (const m of clause.matchAll(MINUTES_RE)) {
      const n = value(m[1]);
      const left = [s.planned - s.logged, ...s.tasks.map((k) => k.minutes - k.logged), ...(s.roadmap ? [s.roadmap.targetMinutes, s.roadmap.targetMinutes - s.logged, s.logged - s.roadmap.targetMinutes] : [])];
      const single = [s.planned, s.logged, ...left, ...s.tasks.flatMap((k) => [k.minutes, k.logged]), ...(s.daily ?? []).flatMap((d) => [d.planned, d.logged])];
      if (m[2] ? !minutePairs.has(`${n}/${Number(m[2])}`) : !single.includes(n)) out.add(`"${m[0]}": tuần này đã học ${s.logged} phút, kế hoạch ${s.planned} phút`);
    }
    for (const m of clause.matchAll(LOGS_RE)) if (value(m[1]) !== s.logCount) out.add(`"${m[0]}": có ${s.logCount} nhật ký học`);
  }
  return [...out];
}

/** The report in the words of code, when the model's numbers stay wrong. */
export function plainNarrative(s: Snapshot): string {
  const c = taskCounts(s);
  const weak = s.quiz.filter((q) => q.correct < q.total).sort((a, b) => a.correct / a.total - b.correct / b.total).slice(0, 3);
  return [
    `Tuần này bạn hoàn thành ${c.done}/${c.total} nhiệm vụ và ghi nhận ${s.logged} phút học trên ${s.planned} phút theo kế hoạch.`,
    weak.length ? `Chủ đề còn câu sai: ${weak.map((q) => `${q.topic} (đúng ${q.correct}/${q.total} câu)`).join(', ')}.` : '',
    c.unfinished ? `Còn ${c.unfinished} nhiệm vụ chưa xong${c.overdue ? `, trong đó ${c.overdue} nhiệm vụ quá hạn` : ''}.` : '',
    s.retest.pending ? `Có ${s.retest.pending} câu hỏi cần làm lại.` : '',
  ].filter(Boolean).join(' ');
}
