import type { Metadata } from "next";
import { GoogleStep } from "@/components/auth/GoogleStep";

export const metadata: Metadata = { title: "Liên kết Google · PersoAI" };

export default function GoogleLinkPage() {
  return <GoogleStep kind="link" />;
}
