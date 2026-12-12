import type { Metadata } from "next";
import { TeamFloorPanel } from "@/components/workspace/team-floor-panel";

export const metadata: Metadata = {
  title: "Team Floor",
  description:
    "Reporting-tree live presence, DTR exception approvals, guardrailed shift and break scheduling, non-SPI onboarding readiness, and probation recommendations.",
};

export default function TeamFloorPage() {
  return <TeamFloorPanel />;
}
