import { getVerifiedSessionContext } from "@/lib/authz";
import {
  buildRateLimitExceededResponse,
  checkAiHandbookRateLimit,
} from "@/lib/security/rate-limit";
import { askHandbookQuestionSchema } from "@/modules/ai-governance/schemas";
import { askHandbookQuestion } from "@/modules/ai-governance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, askHandbookQuestionSchema);

    const rateScope = `${ctx.activeOrg?.orgId ?? "global"}:${ctx.user.id}`;
    const { decision } = checkAiHandbookRateLimit(rateScope);
    if (!decision.allowed) {
      return buildRateLimitExceededResponse(
        decision,
        "Too many handbook questions sent. Wait a moment before retrying."
      );
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await askHandbookQuestion(ctx, data, requestMeta);
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
