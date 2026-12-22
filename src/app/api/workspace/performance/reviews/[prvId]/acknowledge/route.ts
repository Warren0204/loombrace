import { getVerifiedSessionContext } from "@/lib/authz";
import {
  acknowledgeReviewSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/performance/schemas";
import { acknowledgePerformanceReview } from "@/modules/performance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(
  request: Request,
  context: { params: Promise<{ prvId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { prvId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(prvId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_REVIEW_ID",
        "Performance review identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, acknowledgeReviewSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await acknowledgePerformanceReview(ctx, prvId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
