import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { MentorAccess } from "@/components/profile/MentorAccess";
import { ProfileView } from "./ProfileView";

export const metadata: Metadata = { title: "Hồ sơ · PersoAI" };

export default function ProfilePage() {
  return (
    <>
      <PageHeader title={["Hồ sơ học tập", "Learning profile"]} description={["12 trường PersoAI dùng để lập kế hoạch và chọn cách giải thích. Mỗi lần sửa là một phiên bản mới.", "The 12 fields PersoAI uses to plan and to choose how to explain. Each edit creates a new version."]} />
      <MentorAccess />
      <Suspense>
        <ProfileView />
      </Suspense>
    </>
  );
}
