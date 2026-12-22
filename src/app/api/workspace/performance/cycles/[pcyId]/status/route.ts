import { getVerifiedSessionContext } from "@/lib/authz";
import {
  updateCycleStatusSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/performance/schemas";
import { updatePerformanceCycleStatus } from "@/modules/performance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ pcyId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { pcyId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(pcyId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_CYCLE_ID",
        "Performance cycle identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, updateCycleStatusSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await updatePerformanceCycleStatus(ctx, pcyId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
