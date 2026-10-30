import type { Metadata } from "next";
import { CreateOrgForm } from "@/features/auth/create-org-form";

export const metadata: Metadata = { title: "Set up your workspace · RuyaFlow" };

export default function OnboardingPage() {
  return <CreateOrgForm />;
}
