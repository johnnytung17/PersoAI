import type { Metadata } from "next";
import { Suspense } from "react";
import { ProfileView } from "./ProfileView";

export const metadata: Metadata = { title: "Hồ sơ · PersoAI" };

export default function ProfilePage() {
  return (
    <Suspense>
      <ProfileView />
    </Suspense>
  );
}
