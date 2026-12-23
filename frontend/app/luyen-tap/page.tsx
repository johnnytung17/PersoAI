import type { Metadata } from "next";
import { StudyView } from "@/components/study/StudyView";

export const metadata: Metadata = { title: "Luyện tập · PersoAI" };

export default function StudyPage() {
  return (
    <>
      <StudyView />
    </>
  );
}
