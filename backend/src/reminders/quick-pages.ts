import { ddmm, isoWeekday, WEEKDAY } from '../common/dates';
import { escHtml as esc, LABELS, MailLang, pick, QUICK_QUESTION } from './mail-templates';
import type { DaySummary, MakeupItem, QuickTask } from './quick-actions.service';

/** The pages behind the email buttons: plain server-rendered HTML for a phone, no scripts. Everything from the database is escaped. */

const CSS = `*{box-sizing:border-box}body{margin:0;background:#f4f6fb;font:16px/1.45 'Segoe UI',Arial,sans-serif;color:#1b1f2a}
main{max-width:480px;margin:0 auto;padding:16px}.card{background:#fff;border-radius:8px;padding:20px}h1{font-size:20px;margin:0 0 8px}
p{margin:0 0 10px}ul{margin:0 0 12px;padding-left:20px}.btn{display:block;width:100%;margin-top:10px;padding:12px 16px;border-radius:8px;border:1px solid #0056D2;background:#0056D2;color:#fff;font:600 16px inherit;text-align:center;text-decoration:none;cursor:pointer}
.sec{background:#fff;color:#0056D2}.plain{background:#fff;color:#4b5563;border-color:#d1d5db}fieldset{border:0;padding:0;margin:0 0 14px}legend{font-weight:600;margin-bottom:6px}
label.opt{display:block;border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;margin:6px 0}.muted{color:#6b7280;font-size:14px}`;

const page = (title: string, body: string, lang: MailLang) =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${esc(title)} · PersoAI</title><style>${CSS}</style></head><body><main><div class="card">${body}</div></main></body></html>`;

const link = (href: string, label: string, cls = '') => `<a class="btn ${cls}" href="${esc(href)}">${esc(label)}</a>`;
const WEEKDAY_EN = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** A day label written by the server in Vietnamese, in English. */
const dayEn = (s: string) => Object.entries(WEEKDAY).reduce((out, [n, vi]) => out.split(vi).join(WEEKDAY_EN[Number(n)] ?? vi), s);
const label = (date: string, time: string | null, lang: MailLang) => `${(lang === 'en' ? WEEKDAY_EN : WEEKDAY)[isoWeekday(date)]}, ${ddmm(date)}${time ? `, ${time.slice(0, 5)}` : ''}`;
const minutes = (n: number, lang: MailLang) => `${n} ${pick(lang, 'phút', 'min')}`;
const taskLine = (t: QuickTask, lang: MailLang) => `<li>${t.start_time ? `${esc(t.start_time.slice(0, 5))}: ` : ''}${esc(t.title)} (${minutes(t.minutes, lang)})</li>`;

export const messagePage = (title: string, text: string, lang: MailLang = 'vi') => page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`, lang);

export function menuPage(token: string, lang: MailLang): string {
  const u = `/api/q/${token}`;
  return page(pick(lang, 'Việc hôm nay', "Today's tasks"), `<h1>${esc(QUICK_QUESTION[lang])}</h1>${link(`${u}?a=busy`, LABELS[lang].busy)}${link(`${u}?a=sick`, LABELS[lang].sick, 'sec')}${link(`${u}?a=ok`, LABELS[lang].ok, 'plain')}`, lang);
}

export const okPage = (lang: MailLang) => messagePage(pick(lang, 'Đã giữ nguyên lịch', 'Plan unchanged'), pick(lang, 'Lịch hôm nay không đổi. Chúc bạn học tốt!', "Today's plan stays as it is. Happy studying!"), lang);

export function confirmPage(token: string, reason: 'busy' | 'sick', tasks: QuickTask[], lang: MailLang): string {
  const t = (vi: string, en: string) => pick(lang, vi, en);
  if (!tasks.length) {
    const title = t('Không còn việc để dời', 'Nothing left to move');
    return page(title, `<h1>${title}</h1><p>${t('Hôm nay không còn việc nào chưa xong.', 'No unfinished task is left today.')}</p>${link(`/api/q/${token}?s=makeup`, t('Xem việc chờ làm bù', 'See tasks waiting for a new day'), 'sec')}`, lang);
  }
  return page(
    t('Dời việc hôm nay', "Move today's tasks"),
    `<h1>${t('Dời việc hôm nay?', "Move today's tasks?")}</h1><p>${t('Lý do', 'Reason')}: <strong>${reason === 'busy' ? t('Bận đột xuất', 'Something came up') : t('Ốm, mệt', 'Ill or tired')}</strong>. ${t('Các việc sau sẽ được đánh dấu là bỏ lỡ, và ở bước sau bạn chọn ngày làm bù:', 'These tasks will be marked as missed; in the next step you pick a new day:')}</p><ul>${tasks.map((x) => taskLine(x, lang)).join('')}</ul>
<form method="post" action="/api/q/${token}"><input type="hidden" name="step" value="confirm"><input type="hidden" name="a" value="${reason}"><button class="btn" type="submit">${t('Xác nhận', 'Confirm')}</button></form>${link(`/api/q/${token}?a=ok`, t('Không, giữ nguyên', 'No, keep the plan'), 'plain')}`,
    lang,
  );
}

export function makeupPage(token: string, items: MakeupItem[], lang: MailLang): string {
  const t = (vi: string, en: string) => pick(lang, vi, en);
  if (!items.length) return messagePage(t('Không có việc chờ làm bù', 'Nothing waiting for a new day'), t('Mọi việc bỏ lỡ hôm nay đã có lịch làm bù.', "Every task missed today already has a new day."), lang);
  const fields = items
    .map(
      (it) => `<fieldset><legend>${esc(it.title)} (${minutes(it.minutes, lang)})</legend>
${it.slots.map((s) => `<label class="opt"><input type="radio" name="d_${it.id}" value="${esc(s.date)}"> ${esc(lang === 'en' ? dayEn(s.label) : s.label)}</label>`).join('')}
<label class="opt"><input type="radio" name="d_${it.id}" value="" checked> ${t('Để sau, mình tự chọn trong ứng dụng', "Later, I'll choose in the app")}</label>${it.slots.length ? '' : `<p class="muted">${t('Chưa có ngày trống trong 7 ngày tới.', 'No free day in the next 7 days.')}</p>`}</fieldset>`,
    )
    .join('');
  const title = t('Chọn ngày làm bù', 'Pick a new day');
  return page(title, `<h1>${title}</h1><form method="post" action="/api/q/${token}"><input type="hidden" name="step" value="makeup">${fields}<button class="btn" type="submit">${t('Lưu lịch làm bù', 'Save')}</button></form>`, lang);
}

export function donePage(rows: DaySummary[], lang: MailLang): string {
  const t = (vi: string, en: string) => pick(lang, vi, en);
  const items = rows.map((r) => `<li>${esc(r.title)}: ${r.m_date ? `${t('làm bù', 'moved to')} ${esc(label(r.m_date, r.m_time, lang))}` : t('chưa xếp, chọn trong ứng dụng', 'not scheduled yet, choose in the app')}</li>`).join('');
  return page(t('Đã lưu', 'Saved'), `<h1>${t('Đã lưu', 'Saved')}</h1><ul>${items}</ul><p class="muted">${t('Bạn có thể đóng trang này.', 'You can close this page.')}</p>`, lang);
}
