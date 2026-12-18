import { getVerifiedSessionContext } from "@/lib/authz";
import { getLeaveWorkspaceState } from "@/modules/leave/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const yearRaw = url.searchParams.get("year")?.trim();
    let cycleYear: number | undefined;
    if (yearRaw) {
      if (!/^\d{4}$/.test(yearRaw)) {
        throw new ModuleError(
          422,
          "422_INVALID_CYCLE_YEAR",
          "year query parameter must be a 4-digit year."
        );
      }
      cycleYear = Number.parseInt(yearRaw, 10);
    }

    const state = await getLeaveWorkspaceState(ctx, { cycleYear });
    return jsonSuccess(state, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
