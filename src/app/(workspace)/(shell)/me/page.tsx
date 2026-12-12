import type { Metadata } from "next";
import { SelfServiceWorkspacePanel } from "@/components/workspace/self-service-panel";

export const metadata: Metadata = {
  title: "My Workspace",
  description:
    "Daily self-service shift punching, break tracking, department presence, personal 201 files with RA 8792 e-sign and SC ENF notarization guardrails, and locked Day-1 probation standards.",
};

export default function MyWorkspacePage() {
  return <SelfServiceWorkspacePanel />;
}
