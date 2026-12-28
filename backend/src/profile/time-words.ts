// The plan rules read the time fields in one Vietnamese form ("T4 cả ngày; T5 18:00–22:00"). A student using the app in
// English types "Wed all day; Thu 6pm-10pm": this puts such input into that form before it is checked or saved. Pure functions.

/** A whole-word match that does not split Vietnamese words ("còn" must not contain "on"). */
const word = (source: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, 'giu');

const DAY_CODES = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const DAY_FULL = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
const DAY_WORDS = ['mon(?:days?)?', 'tue(?:s|sdays?)?', 'wed(?:nesdays?)?', 'thu(?:r|rs|rsdays?)?', 'fri(?:days?)?', 'sat(?:urdays?)?', 'sun(?:days?)?'];
const VI_DAYS = ['thứ\\s*(?:hai|2)', 'thứ\\s*(?:ba|3)', 'thứ\\s*(?:tư|4)', 'thứ\\s*(?:năm|5)', 'thứ\\s*(?:sáu|6)', 'thứ\\s*(?:bảy|7)', 'chủ\\s*nhật'];

/** Ready answers of the choice fields, as shown in English → as saved. */
const CHOICES: Record<string, Record<string, string>> = {
  preferred_times: { morning: 'Sáng', mornings: 'Sáng', afternoon: 'Chiều', afternoons: 'Chiều', evening: 'Tối', evenings: 'Tối', night: 'Tối', 'it varies': 'Không cố định', 'buổi sáng': 'Sáng', 'buổi chiều': 'Chiều', 'buổi tối': 'Tối' },
  rest_days: { 'no rest day': 'Không nghỉ', none: 'Không nghỉ' },
  busy_slots: { none: 'Không có', 'not busy': 'Không có' },
  work_hours_week: { none: '0', no: '0', 'i do not work': '0', "i don't work": '0' },
  learning_style: { reading: 'Đọc tài liệu', examples: 'Xem ví dụ', exercises: 'Làm bài tập' },
  explain_language: { vietnamese: 'Tiếng Việt', english: 'Tiếng Anh', both: 'Kết hợp' },
};

const TIME_KEYS = new Set(['busy_slots', 'preferred_times', 'rest_days']);
const ENGLISH_TIME = word(
  [...DAY_WORDS, 'all day', 'whole day', 'mornings?', 'afternoons?', 'evenings?', 'nights?', 'weekdays?', 'weekends?', 'every\\s*day', 'daily', 'before', 'after'].join('|') +
    '|\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m\\.?',
);

const clock = (_: string, h: string, m: string | undefined, half: string) => `${(Number(h) % 12) + (half.toLowerCase() === 'p' ? 12 : 0)}:${m ?? '00'}`;

/** "Mon-Fri" and "T2 đến T6" → "T2, T3, T4, T5, T6". */
const expandRanges = (s: string) =>
  s.replace(/(T[2-7]|CN)\s*(?:-|–|to|đến|tới)\s*(T[2-7]|CN)/gi, (all, a: string, b: string) => {
    const from = DAY_CODES.indexOf(a.toUpperCase());
    const to = DAY_CODES.indexOf(b.toUpperCase());
    return to > from ? DAY_CODES.slice(from, to + 1).join(', ') : all;
  });

/** English words of a time text → the Vietnamese words the rules read; days become T2…CN. */
function toCodes(value: string): string {
  let s = value.replace(/(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?!\p{L})/giu, clock);
  s = s.replace(word('every\\s*day|daily'), DAY_CODES.join(', '));
  s = s.replace(word('weekdays?'), DAY_CODES.slice(0, 5).join(', '));
  s = s.replace(word('weekends?'), 'T7, CN');
  [...DAY_WORDS.entries()].forEach(([i, re]) => (s = s.replace(word(`${re}|${VI_DAYS[i]}`), DAY_CODES[i])));
  s = s.replace(word('(?:the\\s+)?whole day|all day(?:\\s+long)?|all(?=\\s+(?:T[2-7]|CN))'), 'cả ngày');
  s = s.replace(word('mornings?'), 'sáng').replace(word('afternoons?'), 'chiều').replace(word('evenings?|nights?'), 'tối');
  s = s.replace(word('before'), 'trước').replace(word('after'), 'sau');
  s = s.replace(/(\d(?:[:h]\d{2})?)\s*(?:to|until|till)\s*(?=\d)/gi, '$1–');
  s = s.replace(word("i am|i'm|busy|on|at|in the|the|from|every|also"), ' ');
  return expandRanges(s.replace(word('and'), 'và'));
}

/** One entry per "days + time": "T2 sáng, T3 chiều" would otherwise lose the second one. Days go first, as the parser expects. */
function busyEntries(value: string): string {
  return value
    .replace(/cả ngày\s+(T[2-7]|CN)(?![\p{L}\p{N}])/giu, '$1 cả ngày') // "all Wednesday"
    .replace(/(cả ngày|sáng|chiều|tối|(?<![T\d])\d{1,2}(?:[:h]\d{2})?)\s*(?:,|và)\s*(?=(?:T[2-7]|CN)(?![\p{L}\p{N}]))/giu, '$1; ')
    .split(/[;\n]+/)
    .map((entry) => {
      const days = entry.match(/(?<![\p{L}\p{N}])(?:T[2-7]|CN)(?![\p{L}\p{N}])/giu) ?? [];
      const rest = entry
        .replace(/(?<![\p{L}\p{N}])(?:T[2-7]|CN)(?![\p{L}\p{N}])/giu, ' ')
        .replace(/(?<![\p{L}\p{N}])và(?![\p{L}\p{N}])|[,&/]/giu, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s:\-–.]+|[\s:\-–.]+$/g, '');
      return days.length ? `${days.map((d) => d.toUpperCase()).join(', ')} ${rest}`.trim() : entry.trim();
    })
    .filter(Boolean)
    .join('; ');
}

/** The value as it is saved. A Vietnamese value that the rules already read is returned unchanged. */
export function canonicalValue(key: string, value: string): string {
  const s = value.trim().normalize('NFC');
  const choice = CHOICES[key]?.[s.toLowerCase().replace(/\.$/, '')];
  if (choice !== undefined) return choice;
  if (!TIME_KEYS.has(key)) return s;
  const english = s.match(ENGLISH_TIME) !== null;
  if (key === 'busy_slots') {
    const out = busyEntries(english || /(?:T[2-7]|CN)\s*(?:-|–|đến|tới)\s*(?:T[2-7]|CN)/i.test(s) ? toCodes(s) : s);
    // Keep the student's own wording when nothing but the separators would change.
    return out === s.split(/[;\n]+/).map((x) => x.trim()).filter(Boolean).join('; ') ? s : out;
  }
  if (!english) return s;
  const codes = toCodes(s);
  if (key === 'preferred_times') return codes.replace(/\s+/g, ' ').trim();
  const days = codes.match(/T[2-7]|CN/g);
  // Rest days are saved with full day names, like the ready answers.
  return days ? [...new Set(days)].map((d) => DAY_FULL[DAY_CODES.indexOf(d)]).join(', ') : s;
}

export function canonicalValues<T extends Record<string, string | null | undefined>>(values: T): T {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'string' && v ? canonicalValue(k, v) : v])) as T;
}
