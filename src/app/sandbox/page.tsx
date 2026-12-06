import type { Metadata } from "next";
import { WorkspaceShell } from "@/components/sandbox/workspace-shell";
import { getPublicUrls } from "@/lib/config/public-urls";

export const metadata: Metadata = {
  title: "Interactive Workspace Sandbox",
  description:
    "Explore the Loombrace HR, 201 Vault, Live Shift Presence, and Unified Probation workspace using synthetic Metro Cebu SME & BPO mock fixtures with zero real PII.",
};

export default function SandboxPage() {
  const publicUrls = getPublicUrls();

  return <WorkspaceShell supportUrl={publicUrls.supportUrl} />;
}
