import { getVerifiedSessionContext } from "@/lib/authz";
import { finalizeProbationOutcomeSchema } from "@/modules/probation/schemas";
import { finalizeProbationOutcome } from "@/modules/probation/service";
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
      finalizeProbationOutcomeSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await finalizeProbationOutcome(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
