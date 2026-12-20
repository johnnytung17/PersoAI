// Turns the profile field "Giờ bận cố định" (free text) into rows for the busy_slot table, which the weekly plan reads.
// Format the survey extraction asks for: "T3 13:00–17:00; T7 cả ngày; T5, T6 sáng". Anything that cannot be read is skipped, never guessed.

export type ParsedBusySlot = { weekday: number; label: string; allDay: boolean; start: string | null; end: string | null };

const DAYS: Record<string, number> = { T2: 1, T3: 2, T4: 3, T5: 4, T6: 5, T7: 6, CN: 7 };
// Rough hours for a part of the day when the student gave no clock times.
const PARTS: { re: RegExp; start: string; end: string }[] = [
  { re: /sáng/i, start: '07:00', end: '11:00' },
  { re: /chiều/i, start: '13:00', end: '17:00' },
  { re: /tối/i, start: '18:00', end: '22:00' },
];

const pad = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

// "thứ 3", "thứ ba", "chủ nhật" → T3, T3, CN, so the student can type either form when editing the field.
const NAMED: [RegExp, string][] = [
  [/thứ\s*(?:hai|2)\b/gi, 'T2'],
  [/thứ\s*(?:ba|3)\b/gi, 'T3'],
  [/thứ\s*(?:tư|4)\b/gi, 'T4'],
  [/thứ\s*(?:năm|5)\b/gi, 'T5'],
  [/thứ\s*(?:sáu|6)\b/gi, 'T6'],
  [/thứ\s*(?:bảy|7)\b/gi, 'T7'],
  [/chủ\s*nhật/gi, 'CN'],
];

export function parseBusySlots(text: string | null | undefined): ParsedBusySlot[] {
  if (!text) return [];
  const out: ParsedBusySlot[] = [];
  const normalized = NAMED.reduce((s, [re, to]) => s.replace(re, to), text);
  for (const raw of normalized.split(/[;\n]+/)) {
    const token = raw.trim();
    if (!token) continue;
    const head = token.match(/^((?:T[2-7]|CN)(?:\s*(?:,|\/|&|và)\s*(?:T[2-7]|CN))*)\s*[:\-–]?\s*(.*)$/i);
    if (!head) continue;
    const weekdays = [...head[1].toUpperCase().matchAll(/T[2-7]|CN/g)].map((x) => DAYS[x[0]]);
    const rest = head[2].trim();
    const label = rest || 'Bận';

    let slot: { allDay: boolean; start: string | null; end: string | null } | null = null;
    const range = rest.match(/(\d{1,2})(?:[:h](\d{2})?)?\s*(?:[–\-]|đến|tới)\s*(\d{1,2})(?:[:h](\d{2})?)?/i);
    if (/cả ngày/i.test(rest)) {
      slot = { allDay: true, start: null, end: null };
    } else if (range) {
      const sh = Number(range[1]);
      const sm = Number(range[2] ?? 0);
      const eh = Number(range[3]);
      const em = Number(range[4] ?? 0);
      if (sh < 24 && eh <= 24 && sm < 60 && em < 60 && eh * 60 + em > sh * 60 + sm) slot = { allDay: false, start: pad(sh, sm), end: eh === 24 ? '23:59' : pad(eh, em) };
    } else {
      const part = PARTS.find((p) => p.re.test(rest));
      if (part) slot = { allDay: false, start: part.start, end: part.end };
    }
    if (!slot) continue;
    for (const weekday of weekdays) out.push({ weekday, label, ...slot });
  }
  return out;
}
