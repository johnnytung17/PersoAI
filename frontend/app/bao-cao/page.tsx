import type { Metadata } from "next";
import { ReportView } from "@/components/report/ReportView";

export const metadata: Metadata = { title: "Báo cáo tuần · PersoAI" };

export default function ReportPage() {
  return <ReportView />;
}
