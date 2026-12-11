import type { Metadata } from "next";
import { OperationsPanel } from "@/components/workspace/operations-panel";

export const metadata: Metadata = {
  title: "Operations & Presence",
  description:
    "Monitor live break presence, outbound chat webhooks, statutory shift guardrails, DTR exceptions, and payroll-ready CSV exports.",
};

export default function OperationsPage() {
  return <OperationsPanel />;
}
