import { getVerifiedSessionContext } from "@/lib/authz";
import { createPerformanceCycleSchema } from "@/modules/performance/schemas";
import { createPerformanceCycle } from "@/modules/performance/service";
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
      createPerformanceCycleSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createPerformanceCycle(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
