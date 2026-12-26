import type { Metadata } from "next";
import { AvailabilityView } from "@/components/schedule/AvailabilityView";
import { PageHeader } from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Giờ rảnh · PersoAI" };

export default function AvailabilityPage() {
  return (
    <>
      <PageHeader title={["Giờ rảnh", "Free hours"]} description={["Chọn những giờ bạn học được trong tuần. Kế hoạch và buổi học bù chỉ được xếp vào các giờ này.", "Choose the hours you can study each week. Plans and makeup sessions are placed only in these hours."]} />
      <AvailabilityView />
    </>
  );
}
