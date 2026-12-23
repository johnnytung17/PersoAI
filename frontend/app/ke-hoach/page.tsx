import type { Metadata } from "next";
import { PlanView } from "@/components/plan/PlanView";

export const metadata: Metadata = { title: "Kế hoạch tuần · PersoAI" };

export default function PlanPage() {
  return <PlanView />;
}
