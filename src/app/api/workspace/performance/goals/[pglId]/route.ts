import { getVerifiedSessionContext } from "@/lib/authz";
import {
  updatePerformanceGoalSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/performance/schemas";
import {
  deletePerformanceGoal,
  updatePerformanceGoal,
} from "@/modules/performance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ pglId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { pglId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(pglId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_GOAL_ID",
        "Goal identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(
      request,
      updatePerformanceGoalSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await updatePerformanceGoal(ctx, pglId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ pglId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { pglId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(pglId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_GOAL_ID",
        "Goal identifier must be a valid UUID."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const result = await deletePerformanceGoal(ctx, pglId, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
