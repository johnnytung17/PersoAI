import type { Metadata } from "next";
import { GoogleStep } from "@/components/auth/GoogleStep";

export const metadata: Metadata = { title: "Hoàn tất tài khoản · PersoAI" };

export default function GoogleSignUpPage() {
  return <GoogleStep kind="new" />;
}
