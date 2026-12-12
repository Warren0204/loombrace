import type { Metadata } from "next";
import { ProbationOversightPanel } from "@/components/workspace/probation-oversight-panel";

export const metadata: Metadata = {
  title: "HR Probation Oversight",
  description:
    "OU-scoped 180-day probation triage, immutable Day-1 standards verification, Mariwasa bilateral extension enforcement, global cadence templates, and statutory escalation schedule.",
};

export default function ProbationOversightPage() {
  return <ProbationOversightPanel />;
}
