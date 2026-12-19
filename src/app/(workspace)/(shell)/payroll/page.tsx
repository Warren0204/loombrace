import type { Metadata } from "next";
import { PayrollAdminPanel } from "@/components/workspace/payroll/payroll-admin-panel";

export const metadata: Metadata = {
  title: "Payroll",
  description:
    "Philippine statutory payroll computation (SSS 2025/2026 + WISP/EC, PhilHealth 5%, Pag-IBIG Circular 460, BIR TRAIN), PD 851 13th-month accrual, frozen archival payslips, and remittance CSV exports.",
};

export default function PayrollAdministrationPage() {
  return <PayrollAdminPanel />;
}
