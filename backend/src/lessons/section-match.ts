// Which lesson a task is about: matches the task's words with the sections of the course's documents. Plain word matching
// (no AI call, no retrieval), so the same task always gives the same answer and it works while ai-service is off.
import type { DbService } from '../db/db.service';

/** One section (or topic) of a document. `text` = what is asked about it, used to match words the title does not have. */
export type CourseSection = { documentId: number; doc: string; title: string; text: string };
/** `named` = words of the task's title found in the section's own title, the rare ones only. */
export type RankedSection = CourseSection & { score: number; named: string[] };

/** Different names of one idea → one spelling. Written without accents; applied to tasks and sections alike. */
const SAME: [RegExp, string][] = [
  [/\b(view of data|khung nhin (cua |ve )?du lieu)\b/g, 'viewofdata'],
  [/\b(da tri|multi valued)\b/g, 'multivalued'],
  [/\b(rang buoc toan ven|integrity constraints?)\b/g, 'toanven rangbuoc'],
  [/\b((chuyen|convert|doi) (so do |mo hinh |luoc do )?(er[dm]?|eer)( diagram| model)? (thanh|sang|to|into)|(anh xa|mapping|map) (so do |mo hinh |luoc do )?(er[dm]?|eer))\b/g, 'anhxa er'],
  [/\b(chuyen|doi) ((moi )?(ket hop|lien ket|quan he) )/g, 'anhxa relationship '],
  // What goes wrong when updating a badly designed table, not the UPDATE statement.
  [/\b((bat thuong|di thuong)( khi| luc| ve)?( cap nhat| them| chen| sua| xoa)*( du lieu)?|(update |insertion |deletion |insert |delete )?anomal(y|ies))\b/g, 'anomaly'],
  [/\b(eerd?|(enhanced|extended) er|(er|erd) mo rong)\b/g, 'eermodel'],
  [/\b(kieu cha( va)?( kieu)? con|lop cha( va)?( lop)? con|cha con|super ?types?|sub ?types?)\b/g, 'supertype'],
  [/\b(kieu )?(thuc the (ket hop|lien ket)|associative entit(y|ies))\b/g, 'associative'],
  [/\b(tu (ket )?noi( bang)?|self joins?)\b/g, 'self join'],
  [/\b(nhieu nhieu|many to many|m n|n n)\b/g, 'mn'],
  [/\b(them|chen) (du lieu|ban ghi|dong)\b/g, 'insert'],
  [/\b(sua|cap nhat) (du lieu|ban ghi|dong)\b/g, 'update'],
  [/\bxoa (du lieu|ban ghi|dong)\b/g, 'delete'],
  // The groups of SQL commands, unless it is about a trigger on them.
  [/\bdml\b(?! triggers?)/g, 'insert update delete'],
  [/\bddl\b(?! triggers?)/g, 'create table alter drop'],
  [/\bhop giao( va)? (hieu|tru)\b/g, 'union intersection difference'],
  [/\bphep hop\b/g, 'union'],
  [/\bphep giao\b/g, 'intersection'],
  [/\bphep (hieu|tru)\b/g, 'difference'],
  [/\bvariables?\b/g, 'bien'],
  [/\b(toan tu dac biet|like|between)\b/g, 'toantudacbiet'],
  [/\btoan tu\b/g, 'toantu'],
  [/\b(bo phan|partial)\b/g, 'bophan'],
  [/\b(truy van con|truy van long nhau|truy van long|cau truy van con|sub ?quer(y|ies)|nested quer(y|ies))\b/g, 'subquery'],
  [/\b((phep )?(ket noi|noi|ket) ngoai|(left|right|full)( outer)? joins?|outer joins?)\b/g, 'outerjoin join'],
  [/\b((phep )?(ket noi|noi|ket) trong|inner joins?|natural joins?|equi ?joins?)\b/g, 'innerjoin join'],
  [/\b(phep (ket noi|noi|ket)|(ket noi|noi|ket) (cac |nhieu |hai )?bang|joins)\b/g, 'join'],
  [/\b(dang chuan (thu )?(1|mot|nhat)|first normal form)\b/g, 'dangchuan 1nf'],
  [/\b(dang chuan (thu )?(2|hai)|second normal form)\b/g, 'dangchuan 2nf'],
  [/\b(dang chuan (thu )?(3|ba)|third normal form)\b/g, 'dangchuan 3nf'],
  [/\b(dang chuan )?boyce codd( normal form)?\b/g, 'dangchuan bcnf'],
  [/\b(chuan hoa|normali[sz]ation|normali[sz]e)\b/g, 'chuanhoa'],
  [/\b(cac )?(dang chuan|normal forms?)\b/g, 'dangchuan'],
  [/\b(he quan tri( co so du lieu| csdl)?|dbms|rdbms)\b/g, 'dbms'],
  [/\b((quy tac |luat |rang buoc )?toan ven|integrity( rules?| constraints?)?)\b/g, 'toanven'],
  [/\b(gom nhom|nhom du lieu|grouping|group by)\b/g, 'groupby'],
  [/\b(ham (tong hop|gop|ket tap|thong ke)|aggregat(e|ion)s?( functions?)?)\b/g, 'hamtonghop'],
  [/\b(sap xep|sorting|order by)\b/g, 'orderby'],
  [/\b(phu thuoc ham|functional dependenc(y|ies))\b/g, 'phuthuocham'],
  [/\b(bao dong|(attribute )?closure)\b/g, 'baodong'],
  [/\b(khoa ung vien|sieu khoa|candidate keys?|super ?keys?)\b/g, 'khoaungvien khoa'],
  [/\b(cac loai khoa|khoa (chinh|ngoai)|(primary|foreign) keys?)\b/g, 'khoachinhngoai khoa'],
  [/\b(anh xa|mapping)\b/g, 'anhxa'],
  [/\b(dai so quan he|relational algebra)\b/g, 'daisoquanhe'],
  [/\b(mo hinh (du lieu )?quan he|relational (data )?model)\b/g, 'mohinhquanhe'],
  [/\b(mo hinh thuc the( moi)?( lien ket| quan he)?|(so do|mo hinh|luoc do) er[dm]?|entity relationship( model| diagram)?|erd|er (model|diagram)s?)\b/g, 'ermodel'],
  [/\b(thuc the yeu|weak entit(y|ies))\b/g, 'weakentity entity'],
  [/\b(thuc the|entities)\b/g, 'entity'],
  [/\b(moi quan he|moi lien ket|moi ket hop|relationships)\b/g, 'relationship'],
  [/\b(ban so|luc luong)\b/g, 'cardinality'],
  [/\b(thu tuc( luu tru)?|stored proc(edure)?s?|procedures?)\b/g, 'procedure'],
  [/\b(ham (do )?nguoi dung( dinh nghia| tu dinh nghia)?|user defined functions?|udfs?)\b/g, 'udf'],
  [/\b(bay loi|triggers|trigger)\b/g, 'trigger'],
  [/\b(khung nhin|bang ao|views|view)\b/g, 'view'],
  [/\b(phep chieu|projection|project)\b/g, 'phepchieu'],
  [/\b(phep chon|selection)\b/g, 'phepchon'],
  [/\b(tich (descartes|de cac)|cartesian product|cross join)\b/g, 'cartesian'],
  [/\b(vong lap|loops?|while)\b/g, 'while'],
  [/\b(re nhanh|if else)\b/g, 'if else'],
  [/\b(kieu du lieu|du lieu kieu|data types?|n?varchar|int|decimal)\b/g, 'kieudulieu'],
  [/\b(rang buoc|constraints?)\b/g, 'rangbuoc'],
];

/** Words of study instructions, not of a subject. */
const COMMON = new Set(
  `phep toan bo het ket tim thanh chuyen lam bai tap cau hoi quiz on lai doc hoc va voi cac cua cho mot hai ba bon nam la co the de tu den trong ve theo qua duoc khi nao nhu nay do phan tom tat ghi chu viet hieu nam vung luyen buoi tuan ngay phut chuong chapter session slide tai lieu muc khai niem co ban nang cao tong hop thi thu kiem tra trac nghiem dat dung it nhat vi du y chinh nhung nhieu hon tren xong hoan thanh san pham tra loi giai thich thuc hanh ap dung su dung dung thuc hien xac dinh so sanh phan biet liet ke ky thuat bang du lieu truy van cau lenh sql co so csdl database the of and to in for with on from read review practice exercise exercises lesson summary notes write do make study questions question test exam`.split(/\s+/),
);

/** A text in one spelling: no accents, small letters, one word per idea. */
export function fold(text: string): string {
  let s = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9@]+/g, ' ');
  for (const [re, to] of SAME) s = s.replace(re, to);
  return s.trim();
}

/** Single words that say something, plus pairs of neighbours (Vietnamese words are often two syllables). */
function terms(text: string): string[] {
  const words = fold(text).split(' ').filter(Boolean);
  const out: string[] = [];
  for (const [i, w] of words.entries()) {
    if (/^\d+$/.test(w)) continue; // counts and page numbers
    if (!COMMON.has(w) && (w.length > 2 || /\d/.test(w))) out.push(w);
    const next = words[i + 1];
    if (next && w.length > 1 && next.length > 1 && !/^\d+$/.test(next) && !(COMMON.has(w) && COMMON.has(next))) out.push(`${w}_${next}`);
  }
  return out;
}

/** How much a word found only in the questions of a section counts, against one in its title. */
const TEXT_WEIGHT = 0.4;
/** Below this the task's words say nothing sure about any section. */
export const MIN_SCORE = 1.5;

const counts = (list: string[]) => list.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map<string, number>());
/** A word asked about again and again says more than one mentioned once. */
const share = (n: number) => n / (n + 2);

type Words = { title: Set<string>; text: Map<string, number> };
const WORDS_OF = new WeakMap<CourseSection, Words>();
/** The words of a section. Kept while the section is in use: one plan compares dozens of titles with the same sections, and splitting their texts each time held up every other request. */
function wordsOf(section: CourseSection): Words {
  let words = WORDS_OF.get(section);
  if (!words) WORDS_OF.set(section, (words = { title: new Set(terms(section.title)), text: counts(terms(section.text)) }));
  return words;
}

type Scored = RankedSection & { parts: Map<string, number> };

function score(task: { title: string; output?: string | null }, sections: CourseSection[]): Scored[] {
  const bags = sections.map(wordsOf);
  const rarity = (t: string, field: 'title' | 'text') => Math.log(1 + sections.length / (0.5 + bags.filter((b) => b[field].has(t)).length));
  // The title says what the task is about; its output only helps.
  const query = new Map<string, number>();
  for (const t of terms(task.output ?? '')) query.set(t, 0.25);
  for (const t of terms(task.title)) query.set(t, 1);
  const weights = [...query].map(([t, w]) => ({ t, title: w * rarity(t, 'title'), text: w * TEXT_WEIGHT * rarity(t, 'text') }));
  return sections.map((s, i) => {
    const parts = new Map<string, number>();
    for (const w of weights) {
      const v = (bags[i].title.has(w.t) ? w.title : 0) + w.text * share(bags[i].text.get(w.t) ?? 0);
      if (v) parts.set(w.t, v);
    }
    const named = [...query].filter(([t, w]) => w === 1 && !t.includes('_') && bags[i].title.has(t) && bags.filter((b) => b.title.has(t)).length <= 2).map(([t]) => t);
    return { ...s, named, parts, score: [...parts.values()].reduce((a, b) => a + b, 0) };
  });
}

/** Sections by how well they match the task, best first (only those with a score). Pure. */
export function rankSections(task: { title: string; output?: string | null }, sections: CourseSection[]): RankedSection[] {
  return score(task, sections)
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ parts: _parts, ...s }) => s);
}

/** Documents by how much of the task their sections cover together ("INSERT, UPDATE, DELETE" are two sections of one file). */
function rankDocuments(task: { title: string; output?: string | null }, sections: CourseSection[]): { doc: string; score: number; titled: boolean; named: boolean }[] {
  const asked = new Set(terms(task.title));
  const titled = new Set<string>();
  const named = new Set<string>();
  // Here a word is rare when at most 2 documents have it in a title: "JOIN" has several sections, all in two files.
  const files = new Map<string, Set<string>>();
  for (const s of sections) for (const t of wordsOf(s).title) if (!t.includes('_')) files.set(t, (files.get(t) ?? new Set()).add(s.doc));
  const rare = (t: string) => asked.has(t) && (files.get(t)?.size ?? 9) <= 2;
  const docs = new Map<string, Map<string, number>>();
  for (const [i, s] of score(task, sections).entries()) {
    const best = docs.get(s.doc) ?? new Map<string, number>();
    for (const [t, v] of s.parts) best.set(t, Math.max(best.get(t) ?? 0, v));
    const words = [...wordsOf(sections[i]).title];
    if (words.some((t) => asked.has(t))) titled.add(s.doc);
    if (words.some(rare)) named.add(s.doc);
    docs.set(s.doc, best);
  }
  return [...docs].map(([doc, best]) => ({ doc, titled: titled.has(doc), named: named.has(doc), score: [...best.values()].reduce((a, b) => a + b, 0) })).sort((a, b) => b.score - a.score);
}

const MAX_FOCUS = 4;

/**
 * The titles of the sections a task is about, out of an already ranked list; empty when no section stands out.
 * A task naming several things ("1NF, 2NF", "INSERT, UPDATE") gets the section of each.
 */
export function focusOf(ranked: RankedSection[]): string[] {
  if (!ranked.length || ranked[0].score < MIN_SCORE) return [];
  const out = ranked.filter((s) => s.score >= ranked[0].score * 0.6);
  for (const s of ranked) {
    const covered = new Set(out.flatMap((o) => o.named));
    if (!out.includes(s) && s.named.some((t) => !covered.has(t))) out.push(s);
  }
  return out.slice(0, MAX_FOCUS).map((s) => s.title);
}

/** What a task can be besides a subject: working habits, feelings, occasions. Written without accents. */
const NO_SUBJECT = new Set(
  `sai loi sua chua diem yeu manh bu cu moi truoc sau truong nam hom qua thay hoi nghi ngoi nghe giang bang giai de cuong cuoi dau ky giua ra soat lo hong lap danh sach so do tu duy tong ket tu danh gia he thong kien thuc toan bo mon do an nhom lon nho trao doi thao luan flashcard thuat ngu chuan bi hoan thien chua dung hieu cho nhung tung phan con lai gap hay thuong tiep tuc day du ca tat cac mistakes mistake weak points missed work week final exam midterm prepare catch up before after new old past paper papers group project definitions terms key all whole course everything remaining unfinished previous weekly`.split(/\s+/),
);

/**
 * True when the title names a subject ("NoSQL và MongoDB") and no section of the course is about it. A title without a subject
 * ("Ôn tập tổng hợp", "Làm lại bài sai") is not one, and neither is anything in a course whose sections are not known.
 * One accented syllable in common proves nothing ("tế bào" and "bao đóng"); a pair, a keyword or a known term does.
 */
export function outsideCourse(title: string, sections: CourseSection[]): boolean {
  if (!sections.length) return false;
  const syllables = new Set((title.normalize('NFC').toLowerCase().match(/[\p{L}]+/gu) ?? []).filter((w) => /[^a-z]/.test(w)).map((w) => w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')));
  const subject = terms(title).filter((t) => t.split('_').some((w) => !COMMON.has(w) && !NO_SUBJECT.has(w)));
  if (!subject.length) return false;
  const proves = (t: string) => (t.includes('_') ? true : !syllables.has(t));
  const best = Math.max(0, ...score({ title }, sections).map((s) => [...s.parts].reduce((sum, [t, v]) => sum + (proves(t) ? v : 0), 0)));
  return best < MIN_SCORE;
}

/** Terms that name one lesson and nothing else: they decide before the words around them ("2NF và phụ thuộc bộ phận" is 2NF). */
const EXACT = new Set(['1nf', '2nf', '3nf', '4nf', 'bcnf', 'eermodel', 'associative', 'anomaly']);
const exactIn = (text: string) => terms(text).filter((t) => EXACT.has(t));

/** The model's document stays from this share of the best match on: both know something, and words alone can mislead. */
const KEEP = 0.5;

/**
 * The document a task should use: the model's choice stays unless another document matches the task clearly better.
 * `among` limits the choice (the files of the chapter the task names).
 */
export function materialFor(task: { title: string; output?: string | null; material: string }, sections: CourseSection[], among?: string[]): string {
  const allowed = (doc: string) => !among?.length || among.includes(doc);
  const chosen = allowed(task.material) ? task.material : '';
  const exact = exactIn(task.title);
  const naming = new Set(sections.filter((s) => allowed(s.doc) && exact.some((t) => wordsOf(s).title.has(t))).map((s) => s.doc));
  if (naming.has(chosen)) return chosen;
  // Ranked against the whole course first: how rare a word is does not depend on the chapter named.
  const ranked = rankDocuments(task, sections).filter((s) => allowed(s.doc) && (!naming.size || naming.has(s.doc)));
  const best = ranked[0];
  // The task's title has to share a word with a section title: "Làm lại các bài đã sai" says nothing about a subject.
  if (!best || !best.titled || best.score < MIN_SCORE) return chosen || (among?.[0] ?? task.material);
  const own = ranked.find((s) => s.doc === chosen);
  // A document with a section named after a rare word of the title is a sound choice, whatever the other words add up to.
  return own && (own.named || own.score >= best.score * KEEP) ? chosen : best.doc;
}

const MAX_SUBJECTS = 3;
/** Between two subjects of one title: "ER và chuẩn hoá", "bao đóng, sau đó JOIN", "ER; 3NF". */
const BETWEEN = /\s*(?:[,;:+&/]|\s[-–—]\s|(?<![\p{L}])(?:và|va|với|voi|sau đó|sau do|rồi|roi|cùng|cung|and|then|with)(?![\p{L}]))\s*/iu;

/** One subject of a task: the words of the title that name it, and the document that teaches it. */
export type Subject = { title: string; documentId: number; doc: string };

/**
 * The subjects of a task that needs more than one document ("Ôn mô hình ER và phụ thuộc hàm"); empty for a task that one
 * document covers. `material` is the document the plan gave it: it stays the first when it teaches one of the subjects.
 */
export function subjectsOf(task: { title: string; material?: string | null }, sections: CourseSection[], among?: string[]): Subject[] {
  const allowed = (doc: string) => !among?.length || among.includes(doc);
  const parts = task.title.normalize('NFC').split(BETWEEN).filter((p) => terms(p).length);
  if (parts.length < 2) return [];
  const ranks = parts.map((title) => {
    const exact = exactIn(title);
    const naming = new Set(sections.filter((s) => exact.some((t) => wordsOf(s).title.has(t))).map((s) => s.doc));
    return { title, docs: rankDocuments({ title }, sections).filter((d) => allowed(d.doc) && d.named && d.score >= MIN_SCORE && (!naming.size || naming.has(d.doc))) };
  });
  const out: Subject[] = [];
  const main = materialFor({ title: task.title, material: task.material ?? '' }, sections, among);
  for (const { title, docs } of ranks) {
    const best = docs[0];
    if (!best) continue;
    // A document already taken (the task's own first) covers the part when it teaches it about as well as the best one.
    const covers = docs.filter((d) => d.score >= best.score * KEEP).map((d) => d.doc);
    const taken = [main, ...out.map((s) => s.doc)].find((d) => covers.includes(d));
    const doc = taken ?? best.doc;
    const same = out.find((s) => s.doc === doc);
    if (same) same.title += `, ${title}`;
    else out.push({ title, doc, documentId: sections.find((s) => s.doc === doc)!.documentId });
  }
  return out.length > 1 ? out.slice(0, MAX_SUBJECTS) : [];
}

/** From this share of the best match on, a document has something about the subject, even if another one is its main place. */
const TOUCHES = 0.3;

/**
 * The subjects of a text that the course clearly teaches, each with the documents that do, best first; a part that names no subject
 * is left out. `touched` also has the documents that only come near it (foreign keys: chapter 2, but CREATE TABLE in chapter 4 uses them).
 */
export function taughtIn(text: string, sections: CourseSection[]): { title: string; docs: string[]; touched: string[] }[] {
  return text
    .normalize('NFC')
    .split(BETWEEN)
    .filter((p) => terms(p).length)
    .flatMap((title) => {
      const exact = exactIn(title);
      const naming = new Set(sections.filter((s) => exact.some((t) => wordsOf(s).title.has(t))).map((s) => s.doc));
      const all = rankDocuments({ title }, sections);
      const ranked = all.filter((d) => d.titled && (!naming.size || naming.has(d.doc)));
      const best = ranked[0];
      return best && best.named && best.score >= MIN_SCORE ? [{ title, docs: ranked.filter((d) => d.score >= best.score * KEEP).map((d) => d.doc), touched: all.filter((d) => d.score >= best.score * (d.titled ? TOUCHES : KEEP)).map((d) => d.doc) }] : [];
    });
}

/**
 * The sections of a course as this student sees them: those of the ready-made questions, and the topics found in the
 * student's own documents. A document nobody has split into topics yet has none.
 */
export async function courseSections(db: DbService, userId: string, course: string): Promise<CourseSection[]> {
  const rows = await db.query<{ id: number; doc: string; title: string; text: string | null }>(
    `SELECT d.id, d.name AS doc, q.place->>'topic' AS title, string_agg(q.stem || ' ' || COALESCE(q.why_correct, ''), ' ' ORDER BY q.id) AS text
       FROM quiz_item q JOIN document d ON d.id = (q.place->>'documentId')::int
      WHERE q.course_id = $2 AND q.content_ref IS NOT NULL AND q.status = 'active' AND q.place->>'topic' IS NOT NULL AND d.status = 'indexed'
      GROUP BY d.id, d.name, q.place->>'topic'
     UNION ALL
     SELECT d.id, d.name, t.name, NULL
       FROM topic_source ts JOIN topic t ON t.id = ts.topic_id JOIN document d ON d.id = ts.document_id
      WHERE ts.user_id = $1 AND d.course_id = $2 AND d.owner_id = $1 AND d.status = 'indexed'
      ORDER BY 1, 3`,
    [userId, course],
  );
  return rows.map((r) => ({ documentId: r.id, doc: r.doc, title: r.title, text: r.text ?? '' }));
}

/** What each document is about, for the prompts that plan with them; null when nothing is known. */
export function documentTopics(sections: CourseSection[]): Record<string, string[]> | null {
  const out: Record<string, string[]> = {};
  for (const s of sections) if ((out[s.doc] ??= []).length < 12) out[s.doc].push(s.title);
  return Object.keys(out).length ? out : null;
}
