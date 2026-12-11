import type { Metadata } from "next";
import { DashboardOverview } from "@/components/workspace/dashboard-overview";

export const metadata: Metadata = {
  title: "Owner Overview",
  description:
    "Executive overview of active staff capacity, organization units, owner continuity, and statutory shift break guardrails.",
};

export default function DashboardPage() {
  return <DashboardOverview />;
}
