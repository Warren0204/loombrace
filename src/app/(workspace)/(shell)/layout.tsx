import { ProductionWorkspaceShell } from "@/components/workspace/workspace-shell";
import { getPublicUrls } from "@/lib/config/public-urls";

/**
 * Authenticated workspace visual shell layout wrapping `/dashboard`,
 * `/governance`, and `/roster`. Kept inside the `(shell)` route group so
 * `/setup` renders its dedicated single-focus topbar without double headers.
 */
export default function WorkspaceShellLayout({ children }: LayoutProps<"/">) {
  const publicUrls = getPublicUrls();

  return (
    <ProductionWorkspaceShell supportUrl={publicUrls.supportUrl}>
      {children}
    </ProductionWorkspaceShell>
  );
}
