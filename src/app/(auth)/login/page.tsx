import type { Metadata } from "next";
import { SignInForm } from "@/features/auth/sign-in-form";

export const metadata: Metadata = { title: "Sign in · RuyaFlow" };

export default function LoginPage() {
  return <SignInForm />;
}
