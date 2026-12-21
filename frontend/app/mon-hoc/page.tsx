import type { Metadata } from "next";
import { CoursesView } from "./CoursesView";

export const metadata: Metadata = { title: "Môn học & tài liệu · PersoAI" };

export default function CoursesPage() {
  return (
    <CoursesView />
  );
}
