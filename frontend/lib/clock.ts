import { currentLang } from "./i18n";

// The real "today" in Vietnam (UTC+7), same rule as the backend (backend/src/common/dates.ts).
const WEEKDAY = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
const WEEKDAY_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function realToday(): { iso: string; label: string } {
  const d = new Date(Date.now() + 7 * 3600_000);
  const iso = d.toISOString().slice(0, 10);
  const [y, m, day] = iso.split("-");
  return { iso, label: `${(currentLang() === "en" ? WEEKDAY_EN : WEEKDAY)[d.getUTCDay()]}, ${day}/${m}/${y}` };
}
