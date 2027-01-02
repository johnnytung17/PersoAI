import { DraftTask } from './plan-draft';
import { words } from './plan-validator.service';

/** A week may hold at most this many times the minutes of its milestone (the upper bound of V10). */
const OVER = 1.2;
/** Under this a task is too short to study anything (V9). */
const TOO_SHORT = 15;
/** Code never makes a task shorter than this; it drops one instead. */
const MIN_TASK = 30;

const sum = (tasks: DraftTask[]) => tasks.reduce((s, t) => s + t.minutes, 0);
export const maxMinutes = (target: number): number => Math.floor(target * OVER);

/** Only the app sends this rule (the RQ3 prompt stays as it was). Its numbers come from `weekSize`. */
export const FIT_RULE =
  '\n- "targetMinutes" là khối lượng của hướng học sinh viên đã chọn: tổng số phút của "tasks" PHẢI nằm trong "minutesRange", kể cả khi "budgetMinutes" còn nhiều. Cụ thể: xếp "taskCount" nhiệm vụ, mỗi nhiệm vụ khoảng "minutesPerTask" phút. Ít nhiệm vụ là đúng; đừng xếp thêm cho đủ ngày và không tạo nhiệm vụ dưới 15 phút. "weaknesses" chỉ để chọn trọng tâm trong chủ đề của cột mốc, không thêm nhiệm vụ ngoài chủ đề đó. Khối lượng trong "output" và "criteria" phải làm kịp trong số phút của nhiệm vụ.';

/** The week in numbers the model can follow without adding up: how many tasks, how long. At least one per chapter the milestone names. */
export function weekSize(target: number, session: unknown, chapters = 0) {
  const length = Math.min(90, Math.max(30, parseInt(String(session ?? ''), 10) || 60));
  const taskCount = Math.max(1, chapters, Math.round(target / length));
  return { taskCount, minutesPerTask: Math.min(90, Math.max(TOO_SHORT, Math.round(target / taskCount / 5) * 5)), minutesRange: [Math.ceil(target * 0.8), maxMinutes(target)] };
}

/** Tasks the model squeezed in to reach the total. */
export function tooShort(tasks: DraftTask[]): string | null {
  const short = tasks.filter((t) => t.minutes > 0 && t.minutes < TOO_SHORT);
  return short.length ? `Nhiệm vụ quá ngắn, hãy gộp vào nhiệm vụ khác: ${short.map((t) => `${t.title} (${t.minutes} phút)`).join('; ')}` : null;
}

/** What to tell the model when the week holds more than the roadmap asks for; null when it fits. */
export function tooLong(tasks: DraftTask[], target: number): string | null {
  const total = sum(tasks);
  return total > maxMinutes(target) ? `Tổng ${total} phút, nhiều hơn cột mốc ${target} phút của lộ trình: bỏ hoặc gộp bớt nhiệm vụ để còn nhiều nhất ${maxMinutes(target)} phút` : null;
}

/**
 * Last resort after the model was asked once: a task under 15 minutes gets 15, then shorten the tasks, then drop those furthest from the milestone topic
 * (the later one first). `keeps` says whether a shorter list still covers what the milestone names. Pure.
 */
export function fitMinutes(tasks: DraftTask[], target: number, topic: string, keeps: (tasks: DraftTask[]) => boolean = () => true): DraftTask[] {
  const max = maxMinutes(target);
  const shorten = (list: DraftTask[]) => {
    const ratio = Math.min(1, max / sum(list));
    return list.map((t) => ({ ...t, minutes: Math.min(t.minutes, Math.max(MIN_TASK, Math.floor((t.minutes * ratio) / 5) * 5)) }));
  };
  const about = words(topic);
  const near = (t: DraftTask) => [...words(`${t.title} ${t.output}`)].filter((w) => about.has(w)).length;
  let list = tasks.map((t) => (t.minutes > 0 && t.minutes < TOO_SHORT ? { ...t, minutes: TOO_SHORT } : t));
  if (sum(list) <= max) return list;
  while (sum(shorten(list)) > max && list.length > 1) {
    const order = list.map((t, i) => ({ i, n: near(t) })).sort((a, b) => a.n - b.n || b.i - a.i);
    const out = order.find(({ i }) => keeps(list.filter((_, j) => j !== i)));
    if (!out) break; // every task is needed for a chapter of the milestone: a long week is better than a missing chapter
    list = list.filter((_, j) => j !== out.i);
  }
  return shorten(list);
}
