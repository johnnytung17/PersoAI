import type { Metadata } from "next";
import Link from "next/link";
import { PlanView } from "@/components/plan/PlanView";
import { PageHeader } from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Kế hoạch tuần · PersoAI" };

export default function PlanPage() {
  return (
    <>
      <PageHeader title="Kế hoạch tuần" description="Nhiệm vụ theo ngày, xếp vào giờ rảnh của bạn và được kiểm tra trước khi xác nhận." />
      <p className="-mt-3 mb-5 text-sm">
        <Link href="/gio-ranh" className="font-semibold text-indigo-600 hover:underline">
          Sửa giờ rảnh trong tuần
        </Link>
      </p>
      <PlanView />
    </>
  );
}
