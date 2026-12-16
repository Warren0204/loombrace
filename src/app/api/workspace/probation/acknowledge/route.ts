import { getVerifiedSessionContext } from "@/lib/authz";
import { acknowledgeProbationSchema } from "@/modules/probation/schemas";
import { acknowledgeProbationEvaluation } from "@/modules/probation/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, acknowledgeProbationSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await acknowledgeProbationEvaluation(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
