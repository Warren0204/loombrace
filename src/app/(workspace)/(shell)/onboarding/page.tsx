import type { Metadata } from "next";
import { HrOnboardingPanel } from "@/components/workspace/hr-onboarding-panel";

export const metadata: Metadata = {
  title: "Onboarding Oversight Desk",
  description:
    "OU-scoped Path A pre-boarding queue, SPI-stripped IT provisioning handoffs, and atomic identity promotion with Corporate Domain Lock and 100% pre-boarding session revocation.",
};

export default function HrOnboardingPage() {
  return <HrOnboardingPanel />;
}
