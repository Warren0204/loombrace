import type { Metadata } from "next";
import { ComplianceRegisterPanel } from "@/components/workspace/compliance-register-panel";

export const metadata: Metadata = {
  title: "Compliance & Audit Register",
  description:
    "Append-only audit trail with immutability verification, vault bulk-download anomaly detection, security incident register with 72-hour NPC timers, DBNMS/ASIR exports, and organization AI governance.",
};

export default function ComplianceRegisterPage() {
  return <ComplianceRegisterPanel />;
}
