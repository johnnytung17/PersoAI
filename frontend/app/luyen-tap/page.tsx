import type { Metadata } from "next";
import { StudyView } from "@/components/study/StudyView";
import { PageHeader } from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Luyện tập · PersoAI" };

export default function StudyPage() {
  return (
    <>
      <PageHeader title="Luyện tập" description="Câu hỏi tạo từ tài liệu của bạn, kèm nguồn để kiểm tra lại. Kết quả theo chủ đề cho biết phần nào cần ôn thêm." />
      <StudyView />
    </>
  );
}
