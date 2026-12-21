import { ddmm, isoWeekday, WEEKDAY } from '../common/dates';
import { escHtml as esc, QUICK_QUESTION } from './mail-templates';
import type { DaySummary, MakeupItem, QuickTask } from './quick-actions.service';

/** The pages behind the email buttons: plain server-rendered HTML for a phone, no scripts. Everything from the database is escaped. */

const CSS = `*{box-sizing:border-box}body{margin:0;background:#f4f6fb;font:16px/1.45 'Segoe UI',Arial,sans-serif;color:#1b1f2a}
main{max-width:480px;margin:0 auto;padding:16px}.card{background:#fff;border-radius:8px;padding:20px}h1{font-size:20px;margin:0 0 8px}
p{margin:0 0 10px}ul{margin:0 0 12px;padding-left:20px}.btn{display:block;width:100%;margin-top:10px;padding:12px 16px;border-radius:8px;border:1px solid #0056D2;background:#0056D2;color:#fff;font:600 16px inherit;text-align:center;text-decoration:none;cursor:pointer}
.sec{background:#fff;color:#0056D2}.plain{background:#fff;color:#4b5563;border-color:#d1d5db}fieldset{border:0;padding:0;margin:0 0 14px}legend{font-weight:600;margin-bottom:6px}
label.opt{display:block;border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;margin:6px 0}.muted{color:#6b7280;font-size:14px}`;

const page = (title: string, body: string) =>
  `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${esc(title)} · PersoAI</title><style>${CSS}</style></head><body><main><div class="card">${body}</div></main></body></html>`;

const link = (href: string, label: string, cls = '') => `<a class="btn ${cls}" href="${esc(href)}">${esc(label)}</a>`;
const label = (date: string, time: string | null) => `${WEEKDAY[isoWeekday(date)]}, ${ddmm(date)}${time ? `, ${time.slice(0, 5)}` : ''}`;
const taskLine = (t: QuickTask) => `<li>${t.start_time ? `${esc(t.start_time.slice(0, 5))}: ` : ''}${esc(t.title)} (${t.minutes} phút)</li>`;

export const messagePage = (title: string, text: string) => page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`);

export function menuPage(token: string): string {
  const u = `/api/q/${token}`;
  return page('Việc hôm nay', `<h1>${esc(QUICK_QUESTION)}</h1>${link(`${u}?a=busy`, 'Mình bận, dời việc hôm nay')}${link(`${u}?a=sick`, 'Mình ốm, mệt', 'sec')}${link(`${u}?a=ok`, 'Mình vẫn làm được', 'plain')}`);
}

export const okPage = () => messagePage('Đã giữ nguyên lịch', 'Lịch hôm nay không đổi. Chúc bạn học tốt!');

export function confirmPage(token: string, reason: 'busy' | 'sick', tasks: QuickTask[]): string {
  if (!tasks.length) {
    return page('Không còn việc để dời', `<h1>Không còn việc để dời</h1><p>Hôm nay không còn việc nào chưa xong.</p>${link(`/api/q/${token}?s=makeup`, 'Xem việc chờ làm bù', 'sec')}`);
  }
  return page(
    'Dời việc hôm nay',
    `<h1>Dời việc hôm nay?</h1><p>Lý do: <strong>${reason === 'busy' ? 'Bận đột xuất' : 'Ốm, mệt'}</strong>. Các việc sau sẽ được đánh dấu là bỏ lỡ, và ở bước sau bạn chọn ngày làm bù:</p><ul>${tasks.map(taskLine).join('')}</ul>
<form method="post" action="/api/q/${token}"><input type="hidden" name="step" value="confirm"><input type="hidden" name="a" value="${reason}"><button class="btn" type="submit">Xác nhận</button></form>${link(`/api/q/${token}?a=ok`, 'Không, giữ nguyên', 'plain')}`,
  );
}

export function makeupPage(token: string, items: MakeupItem[]): string {
  if (!items.length) return messagePage('Không có việc chờ làm bù', 'Mọi việc bỏ lỡ hôm nay đã có lịch làm bù.');
  const fields = items
    .map(
      (t) => `<fieldset><legend>${esc(t.title)} (${t.minutes} phút)</legend>
${t.slots.map((s) => `<label class="opt"><input type="radio" name="d_${t.id}" value="${esc(s.date)}"> ${esc(s.label)}</label>`).join('')}
<label class="opt"><input type="radio" name="d_${t.id}" value="" checked> Để sau, mình tự chọn trong ứng dụng</label>${t.slots.length ? '' : '<p class="muted">Chưa có ngày trống trong 7 ngày tới.</p>'}</fieldset>`,
    )
    .join('');
  return page('Chọn ngày làm bù', `<h1>Chọn ngày làm bù</h1><form method="post" action="/api/q/${token}"><input type="hidden" name="step" value="makeup">${fields}<button class="btn" type="submit">Lưu lịch làm bù</button></form>`);
}

export function donePage(rows: DaySummary[]): string {
  const items = rows.map((r) => `<li>${esc(r.title)}: ${r.m_date ? `làm bù ${esc(label(r.m_date, r.m_time))}` : 'chưa xếp, chọn trong ứng dụng'}</li>`).join('');
  return page('Đã lưu', `<h1>Đã lưu</h1><ul>${items}</ul><p class="muted">Bạn có thể đóng trang này.</p>`);
}
