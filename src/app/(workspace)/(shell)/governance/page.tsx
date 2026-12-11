import type { Metadata } from "next";
import { GovernancePanel } from "@/components/workspace/governance-panel";

export const metadata: Metadata = {
  title: "Org & Governance",
  description:
    "Manage organization units, custom permission groups, delegated HRBP scopes, owner continuity, and dual email security policy.",
};

export default function GovernancePage() {
  return <GovernancePanel />;
}
