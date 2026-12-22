import { getVerifiedSessionContext } from "@/lib/authz";
import { createPerformanceGoalSchema } from "@/modules/performance/schemas";
import { createPerformanceGoal } from "@/modules/performance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      createPerformanceGoalSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createPerformanceGoal(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
