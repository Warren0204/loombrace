import type { Metadata } from "next";
import { PreBoardingPortalShell } from "@/components/workspace/preboarding/preboarding-portal-shell";
import { getPublicUrls } from "@/lib/config/public-urls";

export const metadata: Metadata = {
  title: "Pre-Boarding Portal",
  description:
    "Isolated new-hire pre-boarding portal for single-entry profile completion, 201 document uploads with PEME health privacy, and Day-1 RA 8792 electronic signature.",
};

/**
 * Isolated Pre-Boarding Portal (`/preboarding`).
 *
 * Lives directly inside `src/app/(workspace)/` (sibling to `/setup`, strictly
 * outside `(shell)/`) so it shares live in-memory state via `WorkspaceStateProvider`
 * with zero internal sidebar navigation or double headers.
 */
export default function PreBoardingPortalPage() {
  const publicUrls = getPublicUrls();
  return <PreBoardingPortalShell supportUrl={publicUrls.supportUrl} />;
}
