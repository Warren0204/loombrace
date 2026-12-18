import type { Metadata } from "next";
import { LeaveAdminPanel } from "@/components/workspace/leave/leave-admin-panel";

export const metadata: Metadata = {
  title: "Leave & Time Off",
  description:
    "OU-scoped leave approval queue, accruals, Philippine statutory leave floors (Labor Code Art. 95 SIL, RA 11210, RA 8187, RA 11861, RA 9262, RA 9710), and append-only balance ledger.",
};

export default function LeaveAdministrationPage() {
  return <LeaveAdminPanel />;
}
