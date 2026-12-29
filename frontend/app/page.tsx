"use client";

import { GettingStarted } from "@/components/onboarding/GettingStarted";
import { StreakLine } from "@/components/today/StreakLine";
import { TodayView } from "@/components/today/TodayView";
import { useDemo } from "@/lib/demo";

export default function TodayPage() {
  const { ready, setupDone, account } = useDemo();
  if (!ready) return null;
  // key by account so the study session (and the streak) re-initialize when switching sample users.
  return (
    <>
      <StreakLine key={`streak-${account}`} />
      {setupDone ? <TodayView key={account} /> : <GettingStarted />}
    </>
  );
}
