"use client";

import { useDemo } from "@/lib/demo";
import { useLang, type Lang } from "@/lib/i18n";

const OPTIONS: { lang: Lang; title: string }[] = [
  { lang: "vi", title: "Tiếng Việt (thuật ngữ tiếng Anh)" },
  { lang: "en", title: "English" },
];

/** VI | EN switch. From 640 px both options show; on a phone one button shows the current language and flips it, unless `full` asks for both. */
export function LangToggle({ full }: { full?: boolean }) {
  const { lang, tr } = useLang();
  const { changeLang } = useDemo();
  return (
    <>
      <div role="group" aria-label={tr("Ngôn ngữ", "Language")} className={`${full ? "flex" : "hidden sm:flex"} shrink-0 gap-0.5 rounded-lg border border-line-strong p-0.5`}>
        {OPTIONS.map((o) => (
          <button
            key={o.lang}
            type="button"
            lang={o.lang}
            title={o.title}
            aria-pressed={lang === o.lang}
            onClick={() => changeLang(o.lang)}
            className={`focus-ring rounded-md ${full ? "px-4 py-2.5 text-sm" : "px-2 py-0.5 text-xs"} font-semibold uppercase ${lang === o.lang ? "bg-indigo-50 text-indigo-700" : "text-ink-500 hover:text-ink-900"}`}
          >
            {o.lang}
          </button>
        ))}
      </div>
      {!full && <button
        type="button"
        onClick={() => changeLang(lang === "vi" ? "en" : "vi")}
        aria-label={tr("Đang dùng tiếng Việt. Chuyển sang English", "Language: English. Switch to Tiếng Việt")}
        className="focus-ring shrink-0 rounded-lg border border-line-strong px-2 py-1 text-xs font-semibold uppercase text-ink-900 sm:hidden"
      >
        {lang}
      </button>}
    </>
  );
}

/** The choice on the login, registration and password pages: both languages written out, at every width. */
export function LangPicker() {
  const { lang, tr } = useLang();
  const { changeLang } = useDemo();
  return (
    <div role="group" aria-label={tr("Ngôn ngữ", "Language")} className="mb-6 grid grid-cols-2 gap-1 rounded-lg border border-line-strong p-1">
      {(["vi", "en"] as const).map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          aria-pressed={lang === code}
          onClick={() => changeLang(code)}
          className={`focus-ring min-h-[40px] rounded-md text-sm font-semibold ${lang === code ? "bg-indigo-600 text-white" : "text-ink-700 hover:bg-indigo-50"}`}
        >
          {code === "vi" ? "Tiếng Việt" : "English"}
        </button>
      ))}
    </div>
  );
}
