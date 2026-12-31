// Which lesson a task is about: matches the task's words with the sections of the course's documents. Plain word matching
// (no AI call, no retrieval), so the same task always gives the same answer and it works while ai-service is off.
import type { DbService } from '../db/db.service';

/** One section (or topic) of a document. `text` = what is asked about it, used to match words the title does not have. */
export type CourseSection = { documentId: number; doc: string; title: string; text: string };
/** `named` = words of the task's title found in the section's own title, the rare ones only. */
export type RankedSection = CourseSection & { score: number; named: string[] };

/** Different names of one idea → one spelling. Written without accents; applied to tasks and sections alike. */
const SAME: [RegExp, string][] = [
  [/\bview of data\b/g, 'viewofdata'],
  [/\b(chuyen|convert|doi) (so do |mo hinh |luoc do )?(er[dm]?|eer)( diagram| model)? (thanh|sang|to|into)\b/g, 'anhxa er'],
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
  `phep toan bo het ket tim thanh chuyen lam bai tap cau hoi quiz on lai doc hoc va voi cac cua cho mot hai ba bon nam la co the de tu den trong ve theo duoc khi nao nhu nay do phan tom tat ghi chu viet hieu nam vung luyen buoi tuan ngay phut chuong chapter session slide tai lieu muc khai niem co ban nang cao tong hop thi thu kiem tra trac nghiem dat dung it nhat vi du y chinh nhung nhieu hon tren xong hoan thanh san pham tra loi giai thich thuc hanh ap dung su dung dung thuc hien xac dinh so sanh phan biet liet ke ky thuat bang du lieu truy van cau lenh sql co so csdl database the of and to in for with on from read review practice exercise exercises lesson summary notes write do make study questions question test exam`.split(/\s+/),
);

function fold(text: string): string {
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

type Scored = RankedSection & { parts: Map<string, number> };

function score(task: { title: string; output?: string | null }, sections: CourseSection[]): Scored[] {
  const bags = sections.map((s) => ({ title: new Set(terms(s.title)), text: counts(terms(s.text)) }));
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
function rankDocuments(task: { title: string; output?: string | null }, sections: CourseSection[]): { doc: string; score: number; titled: boolean }[] {
  const asked = new Set(terms(task.title));
  const titled = new Set<string>();
  const docs = new Map<string, Map<string, number>>();
  for (const s of score(task, sections)) {
    const best = docs.get(s.doc) ?? new Map<string, number>();
    for (const [t, v] of s.parts) best.set(t, Math.max(best.get(t) ?? 0, v));
    if (terms(s.title).some((t) => asked.has(t))) titled.add(s.doc);
    docs.set(s.doc, best);
  }
  return [...docs].map(([doc, best]) => ({ doc, titled: titled.has(doc), score: [...best.values()].reduce((a, b) => a + b, 0) })).sort((a, b) => b.score - a.score);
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

/** The model's document stays from this share of the best match on: both know something, and words alone can mislead. */
const KEEP = 0.5;

/**
 * The document a task should use: the model's choice stays unless another document matches the task clearly better.
 * `among` limits the choice (the files of the chapter the task names).
 */
export function materialFor(task: { title: string; output?: string | null; material: string }, sections: CourseSection[], among?: string[]): string {
  // Ranked against the whole course first: how rare a word is does not depend on the chapter named.
  const ranked = rankDocuments(task, sections).filter((s) => !among?.length || among.includes(s.doc));
  const chosen = among?.length && !among.includes(task.material) ? '' : task.material;
  const best = ranked[0];
  // The task's title has to share a word with a section title: "Làm lại các bài đã sai" says nothing about a subject.
  if (!best || !best.titled || best.score < MIN_SCORE) return chosen || (among?.[0] ?? task.material);
  const own = ranked.find((s) => s.doc === chosen)?.score ?? 0;
  return own >= best.score * KEEP ? chosen : best.doc;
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
