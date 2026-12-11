import type { Metadata } from "next";
import { SignupForm } from "@/components/auth/signup-form";

export const metadata: Metadata = {
  title: "Create Owner Account",
  description:
    "Create a Loombrace organization owner account with individual work-email accountability, NIST SP 800-63B-4 password guidance, and mandatory AAL2 MFA enrollment.",
};

export default function SignupPage() {
  return <SignupForm />;
}
