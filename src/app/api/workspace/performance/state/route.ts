import { getVerifiedSessionContext } from "@/lib/authz";
import {
  performanceViewSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/performance/schemas";
import { getPerformanceWorkspaceState } from "@/modules/performance/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const rawView = url.searchParams.get("view")?.trim();
    const rawCycleId = url.searchParams.get("cycleId")?.trim() || null;

    let view: "hr" | "team" | "me" | undefined;
    if (rawView) {
      const parsedView = performanceViewSchema.safeParse(rawView);
      if (!parsedView.success) {
        throw new ModuleError(
          422,
          "422_INVALID_PERFORMANCE_VIEW",
          "view must be one of: hr, team, me."
        );
      }
      view = parsedView.data;
    }

    if (rawCycleId && !UUID_PARAM_SCHEMA.safeParse(rawCycleId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_CYCLE_ID",
        "cycleId must be a valid UUID."
      );
    }

    const result = await getPerformanceWorkspaceState(ctx, {
      view,
      cycleId: rawCycleId,
    });
    return jsonSuccess({ ok: true, ...result }, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
