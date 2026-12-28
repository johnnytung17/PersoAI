import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";

export const metadata: Metadata = { title: "Không tìm thấy trang · PersoAI" };

export default function NotFound() {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
      <p className="text-4xl font-bold text-indigo-600" aria-hidden>
        404
      </p>
      <h1 className="page-title">Không tìm thấy trang</h1>
      <p className="max-w-md text-[15px] text-ink-500">Địa chỉ này không có trên PersoAI. Có thể đường dẫn bị gõ sai hoặc trang đã được đổi chỗ.</p>
      <Link href="/" className="btn-primary mt-2">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Về trang Hôm nay
      </Link>
    </div>
  );
}
