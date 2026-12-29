import type { Metadata } from "next";
import { TeachBackView } from "@/components/study/TeachBackView";

export const metadata: Metadata = { title: "Giảng lại cho AI · PersoAI" };

export default function TeachBackPage() {
  return <TeachBackView />;
}
