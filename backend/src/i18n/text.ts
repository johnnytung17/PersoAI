// Pure helpers of the display-time translation (VI | EN switch): which strings of a response are translated, and how
// numbers and people's names are kept out of the text sent to the model.

export type Lang = 'vi' | 'en';

/** Response fields that hold text people read. Everything else (statuses, ids, file names, quotes, notes) is left as stored. */
export const TEXT_KEYS = new Set([
  'title', 'output', 'criteria', 'criterion', 'check', 'topic', 'topics', 'stem', 'options', 'hint', 'whyCorrect', 'whyWrong', 'why',
  'risk', 'focus', 'prereq', 'narrative', 'reason', 'detail', 'label', 'message', 'question', 'load', 'from', 'to', 'courseName',
  'fallbackNote', 'skipReason', 'body', 'summary', 'description', 'explanation', 'prompt', 'name',
  'value', 'chapter', 'chapters', 'subtitle', 'text', 'warning', 'warnings', 'action', 'feedback', 'comment',
  'error', 'short', 'exercise', 'example', 'selfCheck', 'meta', 'followups', 'evidence', 'tag', 'pageLabel',
]);

/** Request fields that may come back from the screen with a translation in them: the stored original is put back. */
export const ECHO_KEYS = new Set([...TEXT_KEYS, 'chapterName', 'answers', 'fields']);

/** Never looked into: the student's documents (verbatim), private notes, and nudge/chat messages of a mentor. */
export const SKIP_KEYS = new Set(['source', 'sources', 'quote', 'material', 'doc', 'documents', 'note', 'notes', 'messages', 'sql', 'solution', 'rows', 'columns', 'avatar', 'email']);

const VIETNAMESE = /[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵầấẩẫậằắẳẵặềếểễệồốổỗộờớởỡợừứửữự]/i;
const ENGLISH = /\b(the|an|of|and|is|are|which|what|how|with|for|your|you|this|that|review|practice|write|solve|read|complete|explain)\b/i;
const NOT_TEXT = /^\s*(https?:\/\/|select\s|insert\s|update\s|delete\s|create\s)|\S+@\S+\.\S+|\.(pdf|docx?|txt|csv|json|png|jpe?g|webp)\s*$/i;

/** Whether a string is written in the other language than the one being shown. */
export function needsTranslation(s: string, lang: Lang, free = false): boolean {
  if (s.length < 2 || s.length > 2000 || NOT_TEXT.test(s) || DATE_LABEL.test(s)) return false;
  if (lang === 'en') return VIETNAMESE.test(s);
  // A free answer of the profile (a goal, a weak point) is often a few words with none of the common English ones.
  if (free) return !VIETNAMESE.test(s) && /[a-z]{3}/i.test(s);
  return !VIETNAMESE.test(s) && ENGLISH.test(s) && s.trim().split(/\s+/).length >= 3;
}

const NUMBER = /\d+(?:[.,:/]\d+)*/g;
// Dates and weekday labels are formatted by the screens themselves (dayText), no model call needed.
const DATE_LABEL = /^((Thứ (Hai|Ba|Tư|Năm|Sáu|Bảy)|Chủ [Nn]hật|T[2-7]|CN)[ ,·]*)?(\d{1,2}\/\d{1,2}(\/\d{4})?)?$/;
// Profile fields that are free text. The other values are ready answers or numbers that screens and rules match exactly.
const FREE_PROFILE = new Set(['semester_goal', 'weaknesses', 'strengths', 'study_year_major']);
const PROFILE_KEYS = new Set(['busy_slots', 'weekly_budget_min', 'preferred_times', 'session_length_min', 'rest_days', 'work_hours_week', 'learning_style', 'explain_language']);

// The ready answers of two choice fields, which the screens translate themselves. A student may say more than these
// ("Tiếng Anh (US)"): such an answer is free text and is translated like the others.
const READY_ANSWERS: Record<string, Set<string>> = {
  learning_style: new Set(['Đọc tài liệu', 'Xem ví dụ', 'Làm bài tập']),
  explain_language: new Set(['Tiếng Việt', 'Tiếng Anh', 'Kết hợp']),
};
const isFreeAnswer = (key: string, value: unknown) => FREE_PROFILE.has(key) || (key in READY_ANSWERS && typeof value === 'string' && !READY_ANSWERS[key].has(value));

/** A person's name as shown in English: without Vietnamese marks. */
export const plainName = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Tuần 2 · 1/4 xong" → "Tuần {n0} · {n1} xong": one translation serves every number; names become {p0}. */
export function mask(s: string, names: string[] = []): { key: string; values: Record<string, string> } {
  const values: Record<string, string> = {};
  let n = 0;
  let key = s.replace(NUMBER, (m) => {
    const slot = `{n${n++}}`;
    values[slot] = m;
    return slot;
  });
  names.forEach((name, i) => {
    if (name.length < 2 || !key.includes(name)) return;
    key = key.replace(new RegExp(escape(name), 'g'), `{p${i}}`);
    values[`{p${i}}`] = name;
  });
  return { key, values };
}

export const unmask = (s: string, values: Record<string, string>): string => s.replace(/\{[np]\d+\}/g, (slot) => values[slot] ?? slot);

/** A translation is only used when it kept exactly the placeholders of its source. */
export const sameSlots = (a: string, b: string): boolean => (a.match(/\{[np]\d+\}/g) ?? []).sort().join() === (b.match(/\{[np]\d+\}/g) ?? []).sort().join();

type Slot = { get: () => string; set: (v: string) => void; free?: boolean };

/** Every string of a JSON value that sits under one of `keys` (arrays and nested objects inherit nothing: each key decides). */
export function textSlots(value: unknown, keys: Set<string>, skip: Set<string>): Slot[] {
  const out: Slot[] = [];
  const walk = (node: unknown, inText: boolean) => {
    if (Array.isArray(node)) {
      node.forEach((v, i) => {
        if (typeof v === 'string') {
          if (inText) out.push({ get: () => node[i] as string, set: (s) => (node[i] = s) });
        } else walk(v, inText);
      });
    } else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>;
      for (const [k, v] of Object.entries(o)) {
        if (skip.has(k)) continue;
        if (k === 'value' && typeof o.key === 'string' && PROFILE_KEYS.has(o.key) && !isFreeAnswer(o.key, v)) continue;
        if (typeof v === 'string') {
          if (keys.has(k)) out.push({ get: () => o[k] as string, set: (s) => (o[k] = s), free: k === 'value' && isFreeAnswer(String(o.key), v) });
        } else walk(v, keys.has(k));
      }
    }
  };
  walk(value, false);
  return out;
}
