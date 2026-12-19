import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { getPayrollWorkspaceState } from "@/modules/payroll/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const periodIdRaw = url.searchParams.get("periodId")?.trim() || undefined;
    if (periodIdRaw && !UUID_PARAM.safeParse(periodIdRaw).success) {
      throw new ModuleError(
        422,
        "422_INVALID_PERIOD_ID",
        "periodId query parameter must be a valid UUID."
      );
    }

    const result = await getPayrollWorkspaceState(ctx, periodIdRaw);
    return jsonSuccess({ ok: true, ...result }, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
