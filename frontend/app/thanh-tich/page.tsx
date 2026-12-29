import type { Metadata } from "next";
import { AchievementsView } from "@/components/achievements/AchievementsView";

export const metadata: Metadata = { title: "Thành tích của tôi · PersoAI" };

export default function AchievementsPage() {
  return <AchievementsView />;
}
