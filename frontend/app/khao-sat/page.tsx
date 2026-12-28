import type { Metadata } from "next";
import { SurveyView } from "@/components/onboarding/SurveyView";

export const metadata: Metadata = { title: "Khảo sát · PersoAI" };

export default function SurveyPage() {
  return <SurveyView />;
}
