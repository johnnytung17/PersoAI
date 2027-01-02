import { taughtIn, type CourseSection } from '../lessons/section-match';
import { chapterDocs, chaptersIn, courseChapters, withoutChapters } from '../quiz/chapters';
import type { DraftTask } from './plan-draft';

type Doc = { id: number; name: string };
/** A chapter of the milestone and its files. */
export type CoverChapter = { chapter: number; files: string[] };
/** One task of the week, its chapter decided by code. */
export type Slot = CoverChapter & { minutes: number };

/** Only for a milestone that names chapters. */
export const COVER_RULE =
  '\n- "mustCover" là các chương của cột mốc; không bỏ chương nào. "slots" là khung của tuần, code đã chia sẵn theo chương: "tasks" PHẢI có đúng số phần tử của "slots", và nhiệm vụ thứ i là việc của slots[i]: thêm vào nó trường "chapter" đúng bằng chapter của slots[i], chọn material trong "files" của slots[i], số phút theo "minutes". Nội dung lấy từ "documentTopics" của các file đó; một nhiệm vụ không cần phủ hết cả chương, hãy chọn phần quan trọng nhất. "weaknesses" chỉ giúp chọn phần đó, không thêm nội dung của chương khác.';

/**
 * The week as a list of tasks to fill in, in chapter order: one for every chapter, what is left for the chapters with a weak point first,
 * then those with more files. Told only to "cover every chapter", the model leaves one out in about half of the weeks.
 */
export function weekSlots(cover: CoverChapter[], size: { taskCount: number; minutesPerTask: number }, weak: string[], sections: CourseSection[]): Slot[] {
  const weight = (c: CoverChapter) => weak.filter((w) => taughtIn(w, sections).some((s) => s.docs.some((d) => c.files.includes(d)))).length * 10 + c.files.length;
  const order = cover.map((c, i) => ({ i, w: weight(c) })).sort((a, b) => b.w - a.w || a.i - b.i);
  const extra = Math.max(0, size.taskCount - cover.length);
  return cover.flatMap((c, i) => {
    const rank = order.findIndex((o) => o.i === i);
    const tasks = 1 + Math.floor(extra / cover.length) + (rank < extra % cover.length ? 1 : 0);
    return Array.from({ length: tasks }, () => ({ chapter: c.chapter, files: c.files, minutes: size.minutesPerTask }));
  });
}

const filesOf = (numbers: number[], docs: Doc[]) => chapterDocs(numbers, docs).found.map((d) => d.name);
/** Nothing is judged about a file whose topics are not known. */
const allKnown = (files: string[], sections: CourseSection[]) => files.length > 0 && files.every((f) => sections.some((s) => s.doc === f));

/** The subjects of a text that are not taught in `files`, each with the documents that do teach it. */
const elsewhere = (text: string, files: string[], sections: CourseSection[]) => {
  const subjects = taughtIn(withoutChapters(text), sections);
  return { subjects, out: subjects.filter((s) => !s.touched.some((d) => files.includes(d))) };
};

/**
 * "Luyện JOIN chương 3" when JOIN is in chapter 4: the chapter the subject belongs to; null when the text is right or nothing sure can be said.
 * Of two chapters that teach it (JOIN: SQL and relational algebra), one of `wanted` (the milestone) counts, then the best match.
 */
export function wrongChapter(text: string, sections: CourseSection[], docs: Doc[], wanted: number[] = []): { said: number; right: number; doc: string } | null {
  const named = chaptersIn(text, courseChapters(docs));
  if (named.length !== 1) return null;
  const files = filesOf(named, docs);
  if (!allKnown(files, sections)) return null;
  const { subjects, out } = elsewhere(text, files, sections);
  if (!out.length || out.length < subjects.length) return null;
  // One chapter has to teach them all, or there is no telling which number is meant.
  const able = courseChapters(docs).filter((n) => {
    const own = filesOf([n], docs);
    return out.every((s) => s.docs.some((d) => own.includes(d)));
  });
  const right = able.some((n) => wanted.includes(n)) ? able.filter((n) => wanted.includes(n)) : able;
  const doc = out[0].docs.find((d) => filesOf(right, docs).includes(d));
  return doc ? { said: named[0], right: right.find((n) => filesOf([n], docs).includes(doc))!, doc } : null;
}

const CHAPTER_RE = /((?:chương|chapter)\s*)(\d{1,2})(?!\d)((?:[\s,:(–-]*(?:session|buổi|phần)\s*)(\d{1,2})(?!\d))?/giu;

/** A milestone ("Chương 3: JOIN") with the chapter its subject belongs to; topic and output are judged together. */
export function rightMilestone<T extends { topic: string | null; output: string }>(ms: T, sections: CourseSection[], docs: Doc[]): T {
  const wrong = wrongChapter(`${ms.topic ?? ''}. ${ms.output}`, sections, docs);
  return wrong ? { ...ms, topic: ms.topic && renumber(ms.topic, wrong), output: renumber(ms.output, wrong) } : ms;
}

/** The number, and the session when the text and the file name both have one. */
function renumber(text: string, { said, right, doc }: { said: number; right: number; doc: string }): string {
  const session = /(?:session|buoi|buổi|phan|phần)[\s_-]*0?(\d{1,2})(?!\d)/iu.exec(doc)?.[1];
  return text.normalize('NFC').replace(CHAPTER_RE, (all, head: string, n: string, tail: string | undefined, s: string | undefined) => {
    if (Number(n) !== said) return all;
    return `${head}${right}${tail && session ? tail.slice(0, tail.length - s!.length) + session : ''}`;
  });
}

/**
 * Tasks whose title names the wrong chapter get the right one, with its file. Anything unsure stays as it is, and a task is never
 * moved out of the chapters of its milestone (`wanted`).
 */
export function rightChapters(tasks: DraftTask[], wanted: number[], sections: CourseSection[], docs: Doc[]): DraftTask[] {
  return tasks.map((t) => {
    const wrong = wrongChapter(t.title, sections, docs, wanted);
    if (!wrong || (wanted.includes(wrong.said) && !wanted.includes(wrong.right))) return t;
    const title = renumber(t.title, wrong);
    return title === t.title.normalize('NFC') ? t : { ...t, title, output: renumber(t.output, wrong), criteria: renumber(t.criteria, wrong), material: wrong.doc };
  });
}

/** What the model is told about titles with the wrong chapter. */
export function chapterMistakes(tasks: DraftTask[], wanted: number[], sections: CourseSection[], docs: Doc[]): string[] {
  return tasks.flatMap((t) => {
    const w = wrongChapter(t.title, sections, docs, wanted);
    return w ? [`Nhiệm vụ "${t.title}" ghi chương ${w.said} nhưng nội dung này thuộc chương ${w.right} (${w.doc})`] : [];
  });
}

/** The outline again, for a draft that left a chapter out. */
export const outlineOf = (slots: Slot[]): string =>
  `Viết lại đúng theo "slots": ${slots.map((s, i) => `nhiệm vụ ${i + 1} là chương ${s.chapter} (${s.files.join(', ')})`).join('; ')}`;

/**
 * Last resort after the model was asked: a task whose chapter has others becomes a review of the chapter left out, in the same place of the
 * week. `uncovered` says which chapters a list leaves out. Nothing is changed when every task is needed for its own chapter. Pure.
 */
export function addMissing(tasks: DraftTask[], cover: CoverChapter[], uncovered: (tasks: DraftTask[]) => number[], weak: string[], sections: CourseSection[]): { tasks: DraftTask[]; added: number[] } {
  let list = tasks;
  const added: number[] = [];
  for (const n of uncovered(tasks)) {
    const chapter = cover.find((c) => c.chapter === n);
    const before = uncovered(list).length;
    const spare = list.map((_, i) => i).filter((i) => uncovered(list.filter((_t, j) => j !== i)).length === before).pop() ?? -1;
    if (!chapter || spare < 0) continue;
    const near = weak.flatMap((w) => taughtIn(w, sections).flatMap((s) => s.docs)).find((d) => chapter.files.includes(d));
    const material = near ?? chapter.files[0];
    const topics = sections.filter((s) => s.doc === material).slice(0, 2).map((s) => s.title);
    const title = `Ôn chương ${n}${topics.length ? `: ${topics.join('; ')}` : ''}`.slice(0, 120);
    list = list.map((t, i) => (i === spare ? { ...t, title, material, output: 'Ghi chú các ý chính của phần này', criteria: 'Tự giải thích lại được từng ý mà không nhìn tài liệu' } : t));
    added.push(n);
  }
  return { tasks: list, added };
}

/** The files a milestone that names chapters is about: those of the chapters, and of any other subject it names itself. Null when that is not known. */
export function milestoneFiles(text: string, cover: CoverChapter[], sections: CourseSection[]): string[] | null {
  const files = cover.flatMap((c) => c.files);
  return allKnown(files, sections) ? [...new Set([...files, ...taughtIn(withoutChapters(text), sections).flatMap((s) => s.docs)])] : null;
}

/** Tasks about a subject outside the chapters of the milestone. */
export function outsideMilestone(tasks: DraftTask[], files: string[] | null, cover: CoverChapter[], sections: CourseSection[]): string[] {
  const list = files ? tasks.filter((t) => elsewhere(t.title, files, sections).out.length) : [];
  return list.length ? [`Nội dung ngoài chương ${cover.map((c) => c.chapter).join(', ')} của cột mốc: ${list.map((t) => `"${t.title}"`).join('; ')}`] : [];
}

/** The weak points a week about chapters can work on; those of other chapters wait for their own week. */
export function weakInside(weak: string[], files: string[] | null, sections: CourseSection[]): string[] {
  return files ? weak.filter((w) => !elsewhere(w, files, sections).out.length) : weak;
}
