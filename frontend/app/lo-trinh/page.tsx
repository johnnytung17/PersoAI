import type { Metadata } from "next";
import { RoadmapView } from "@/components/roadmap/RoadmapView";
import { PageHeader } from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Lộ trình · PersoAI" };

export default function RoadmapPage() {
  return (
    <>
      <PageHeader title={["Lộ trình", "Roadmap"]} hideTitle="desktop" />
      <RoadmapView />
    </>
  );
}
