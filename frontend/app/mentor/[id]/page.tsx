import type { Metadata } from "next";
import { MentorStudent } from "@/components/mentor/MentorStudent";

export const metadata: Metadata = { title: "Học viên · PersoAI" };

export default function MentorStudentPage({ params }: { params: { id: string } }) {
  return <MentorStudent id={params.id} />;
}
