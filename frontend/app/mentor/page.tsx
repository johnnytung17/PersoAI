import type { Metadata } from "next";
import { MentorHome } from "@/components/mentor/MentorHome";
import { PageHeader } from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Học viên của tôi · PersoAI" };

export default function MentorPage() {
  return (
    <>
      <PageHeader title="Học viên của tôi" description="Tiến độ tuần, việc quá hạn và chủ đề cần ôn của các học viên đã đồng ý cho bạn theo dõi." />
      <MentorHome />
    </>
  );
}
