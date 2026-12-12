import type { Metadata } from "next";
import { SuperadminControlPlaneShell } from "@/components/superadmin/superadmin-control-plane-shell";
import { SuperadminStateProvider } from "@/components/superadmin/superadmin-state-provider";
import { getPublicUrls } from "@/lib/config/public-urls";

export const metadata: Metadata = {
  title: "Platform Control Plane",
  description:
    "Isolated Platform Superadmin Control Plane for multi-tenant lifecycle governance, structured organization entitlements, Dual-Proof Hostile Recovery, outbox operations, and immutable control-plane auditing.",
  robots: {
    index: false,
    follow: false,
  },
};

/**
 * Isolated Platform Superadmin Control Plane (`/superadmin`).
 *
 * Lives strictly OUTSIDE `src/app/(workspace)/` and `src/app/(workspace)/(shell)/`
 * with zero tenant sidebar navigation and zero shared employee 201 or PEME state.
 */
export default function SuperadminControlPlanePage() {
  const publicUrls = getPublicUrls();

  return (
    <SuperadminStateProvider>
      <SuperadminControlPlaneShell supportUrl={publicUrls.supportUrl} />
    </SuperadminStateProvider>
  );
}
