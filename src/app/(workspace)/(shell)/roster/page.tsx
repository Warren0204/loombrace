import type { Metadata } from "next";
import { RosterPanel } from "@/components/workspace/roster-panel";

export const metadata: Metadata = {
  title: "Staff Roster",
  description:
    "Manage active staff records, transactional bulk CSV imports, reporting hierarchies, attendance tracking, and immediate offboarding.",
};

export default function RosterPage() {
  return <RosterPanel />;
}
