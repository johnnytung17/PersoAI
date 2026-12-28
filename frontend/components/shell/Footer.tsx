"use client";

import Link from "next/link";
import { useLang, type Pair } from "@/lib/i18n";
import { accountItems, navItems } from "@/lib/mock";

type Group = { title: Pair; links: { href: string; label: Pair }[] };

// Labels come from the menus, so the footer never names a page differently.
const pick = (...hrefs: string[]) => hrefs.map((href) => [...navItems, ...accountItems].find((i) => i.href === href)!);

const studentGroups: Group[] = [
  { title: ["Học tập", "Study"], links: pick("/", "/ke-hoach", "/lo-trinh", "/luyen-tap") },
  { title: ["Theo dõi", "Track"], links: pick("/mon-hoc", "/bao-cao", "/gio-ranh") },
  { title: ["Tài khoản", "Account"], links: pick("/ho-so", "/quyen-rieng-tu") },
];
const mentorGroups: Group[] = [
  { title: ["Hướng dẫn", "Mentoring"], links: [{ href: "/mentor", label: ["Học viên của tôi", "My students"] }] },
  { title: ["Tài khoản", "Account"], links: pick("/quyen-rieng-tu") },
];

export function Footer({ mentor }: { mentor: boolean }) {
  const { tr } = useLang();
  return (
    // Students need room under the text for the bottom menu (narrow) and the floating assistant button (wide).
    <footer className={`border-t border-line bg-muted ${mentor ? "" : "pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-16"}`}>
      <div className="mx-auto max-w-page px-4 py-8 text-sm text-ink-500 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
          <div className="col-span-2 md:col-span-1">
            <p className="text-[22px] font-bold tracking-tight text-indigo-600">
              perso<span className="text-ink-900">AI</span>
            </p>
            <p className="mt-1">{tr("Trợ lý học tập cá nhân", "Personal study assistant")}</p>
          </div>
          <nav aria-label={tr("Liên kết cuối trang", "Footer links")} className="contents">
            {(mentor ? mentorGroups : studentGroups).map((g) => (
              <div key={g.title[0]}>
                <p className="font-semibold text-ink-900">{tr(...g.title)}</p>
                <ul className="mt-3 space-y-2">
                  {g.links.map((l) => (
                    <li key={l.href}>
                      <Link href={l.href} className="focus-ring rounded text-ink-700 hover:text-indigo-600 hover:underline">
                        {tr(...l.label)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mt-8 flex flex-wrap justify-between gap-x-6 gap-y-1 border-t border-line pt-4 text-xs">
          <p>© {new Date().getFullYear()} PersoAI</p>
          <p>{tr("Nội dung do AI tạo có thể sai, hãy đối chiếu với nguồn.", "AI-generated content can be wrong; check it against the sources.")}</p>
        </div>
      </div>
    </footer>
  );
}
