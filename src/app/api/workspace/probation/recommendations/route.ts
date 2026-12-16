import { getVerifiedSessionContext } from "@/lib/authz";
import { submitProbationRecommendationSchema } from "@/modules/probation/schemas";
import { submitManagerRecommendation } from "@/modules/probation/service";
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
      submitProbationRecommendationSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await submitManagerRecommendation(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
