import type { Metadata } from "next";
import { MfaVerifyPanel } from "@/components/auth/mfa-verify-panel";

export const metadata: Metadata = {
  title: "Two-Factor Verification",
  description:
    "Enroll or verify mandatory AAL2 two-factor protection using an authenticator app (TOTP) or WebAuthn Passkey.",
};

export default function MfaVerifyPage() {
  return <MfaVerifyPanel />;
}
