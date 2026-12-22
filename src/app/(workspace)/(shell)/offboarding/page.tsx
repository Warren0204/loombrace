import type { Metadata } from "next";
import { OffboardingAdminPanel } from "@/components/workspace/offboarding/offboarding-admin-panel";

export const metadata: Metadata = {
  title: "Offboarding & IT Assets",
  description:
    "Structured exit clearance, IT asset custody tracking, atomic access revocation, final-pay payroll bridge, and DOLE Certificate of Employment archival.",
};

export default function OffboardingAdministrationPage() {
  return <OffboardingAdminPanel />;
}
