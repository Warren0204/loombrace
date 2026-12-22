import type { Metadata } from "next";
import { PerformanceAdminPanel } from "@/components/workspace/performance/performance-admin-panel";

export const metadata: Metadata = {
  title: "Performance & OKRs",
  description:
    "Annual performance and OKR cycles, weighted goal oversight, calibration lock with anti-self-approval controls, RA 8792 electronic acknowledgment archives, and formula-safe calibration exports.",
};

export default function PerformanceAdministrationPage() {
  return <PerformanceAdminPanel />;
}
