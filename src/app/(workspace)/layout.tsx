import { WorkspaceStateProvider } from "@/components/workspace/workspace-state-provider";

/**
 * Shared state-only layout for all `/(workspace)` routes (`/setup`, `/dashboard`,
 * `/governance`, `/roster`). Renders zero visual chrome so `/setup` retains its
 * single-focus sticky header without double headers while sharing in-memory state
 * across client transitions into `/(shell)` routes.
 */
export default function WorkspaceRootLayout({ children }: LayoutProps<"/">) {
  return <WorkspaceStateProvider>{children}</WorkspaceStateProvider>;
}
