import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = {
  title: "Sign In",
  description:
    "Sign in to Loombrace with your individual work email and password or one-tap WebAuthn Passkey with AAL2 verification.",
};

export default function LoginPage() {
  return <LoginForm />;
}
