"use client";

import { GettingStarted } from "@/components/onboarding/GettingStarted";
import { TodayView } from "@/components/today/TodayView";
import { useDemo } from "@/lib/demo";

export default function TodayPage() {
  const { ready, setupDone, account } = useDemo();
  if (!ready) return null;
  // key by account so the study session re-initializes when switching sample users.
  return setupDone ? <TodayView key={account} /> : <GettingStarted />;
}
