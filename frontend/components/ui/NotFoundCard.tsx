"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useLang } from "@/lib/i18n";

export function NotFoundCard() {
  const { tr } = useLang();
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
      <p className="text-4xl font-bold text-indigo-600" aria-hidden>
        404
      </p>
      <h1 className="page-title">{tr("Không tìm thấy trang", "Page not found")}</h1>
      <p className="max-w-md text-[15px] text-ink-500">{tr("Địa chỉ này không có trên PersoAI. Có thể đường dẫn bị gõ sai hoặc trang đã được đổi chỗ.", "This address does not exist on PersoAI. The link may be mistyped or the page has moved.")}</p>
      <Link href="/" className="btn-primary mt-2">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {tr("Về trang Hôm nay", "Back to Today")}
      </Link>
    </div>
  );
}
