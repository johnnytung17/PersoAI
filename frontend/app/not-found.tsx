import type { Metadata } from "next";
import { NotFoundCard } from "@/components/ui/NotFoundCard";

export const metadata: Metadata = { title: "Không tìm thấy trang · PersoAI" };

export default function NotFound() {
  return <NotFoundCard />;
}
