import type { Metadata } from "next";
import { MentorStudent } from "@/components/mentor/MentorStudent";

export const metadata: Metadata = { title: "Học viên · PersoAI" };

export default async function MentorStudentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MentorStudent id={id} />;
}
