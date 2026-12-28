/** Text and HTML of the daily reminder email. The HTML is for phones: big buttons, no scripts (mail apps would drop them). */

export type MailSection = { title: string; lines: string[]; today?: boolean };
export type QuickLinks = { busy: string; sick: string; ok: string };

export type MailLang = 'vi' | 'en';
export const pick = (lang: MailLang, vi: string, en: string) => (lang === 'en' ? en : vi);
export const QUICK_QUESTION: Record<MailLang, string> = { vi: 'Hôm nay bạn có việc đột xuất không?', en: 'Has something come up today?' };
export const LABELS: Record<MailLang, Record<'busy' | 'sick' | 'ok', string>> = {
  vi: { busy: 'Mình bận, dời việc hôm nay', sick: 'Mình ốm, mệt', ok: 'Mình vẫn làm được' },
  en: { busy: "I'm busy, move today's tasks", sick: "I'm ill or tired", ok: 'I can still do them' },
};

export const quickLinks = (base: string, token: string): QuickLinks => ({
  busy: `${base}/api/q/${token}?a=busy`,
  sick: `${base}/api/q/${token}?a=sick`,
  ok: `${base}/api/q/${token}?a=ok`,
});

export const escHtml = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function dailyText(name: string, sections: MailSection[], footer: string, links?: QuickLinks, lang: MailLang = 'vi'): string {
  const blocks = sections.map((s) => {
    const head = `${s.title}\n${s.lines.join('\n')}`;
    if (!links || !s.today) return head;
    return `${head}\n\n${QUICK_QUESTION[lang]}\n${(['busy', 'sick', 'ok'] as const).map((k) => `• ${LABELS[lang][k]}: ${links[k]}`).join('\n')}`;
  });
  return `${pick(lang, 'Chào', 'Hi')} ${name},\n\n${blocks.join('\n\n')}\n\n${footer}`;
}

function linesHtml(lines: string[]): string {
  let out = '';
  let open = false;
  for (const line of lines.filter((l) => l.trim())) {
    const bullet = line.startsWith('• ');
    if (bullet && !open) ((out += '<ul style="margin:0 0 8px;padding-left:20px">'), (open = true));
    if (!bullet && open) ((out += '</ul>'), (open = false));
    out += bullet ? `<li style="margin:2px 0">${escHtml(line.slice(2))}</li>` : `<p style="margin:0 0 8px">${escHtml(line)}</p>`;
  }
  return out + (open ? '</ul>' : '');
}

const BTN = 'display:block;margin:8px 0 0;padding:12px 16px;border-radius:8px;text-align:center;text-decoration:none;font-weight:600;font-size:15px;';
const STYLE = {
  busy: 'background:#0056D2;color:#ffffff;border:1px solid #0056D2;',
  sick: 'background:#ffffff;color:#0056D2;border:1px solid #0056D2;',
  ok: 'background:#ffffff;color:#4b5563;border:1px solid #d1d5db;',
} as const;

export function dailyHtml(name: string, sections: MailSection[], footer: string, links?: QuickLinks, lang: MailLang = 'vi'): string {
  const body = sections
    .map((s) => {
      const buttons =
        links && s.today
          ? `<div style="margin:12px 0 4px;padding:12px;background:#f4f6fb;border-radius:8px"><p style="margin:0 0 4px;font-weight:600">${escHtml(QUICK_QUESTION[lang])}</p>${(['busy', 'sick', 'ok'] as const)
              .map((k) => `<a href="${escHtml(links[k])}" style="${BTN}${STYLE[k]}">${escHtml(LABELS[lang][k])}</a>`)
              .join('')}</div>`
          : '';
      return `<h2 style="font-size:16px;margin:16px 0 6px">${escHtml(s.title)}</h2>${linesHtml(s.lines)}${buttons}`;
    })
    .join('');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#f4f6fb;font-family:'Segoe UI',Arial,sans-serif;color:#1b1f2a;font-size:15px;line-height:1.45">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:8px"><tr><td style="padding:20px">
<p style="margin:0 0 4px">${pick(lang, 'Chào', 'Hi')} ${escHtml(name)},</p>${body}
<p style="margin:20px 0 0;font-size:12px;color:#6b7280">${escHtml(footer).replace(/\n/g, '<br>')}</p>
</td></tr></table></td></tr></table></body></html>`;
}
