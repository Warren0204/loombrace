import { getVerifiedSessionContext } from "@/lib/authz";
import {
  buildRateLimitExceededResponse,
  checkAiExplainerRateLimit,
} from "@/lib/security/rate-limit";
import { explainGuardrailSchema } from "@/modules/ai-governance/schemas";
import { explainComplianceGuardrail } from "@/modules/ai-governance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, explainGuardrailSchema);

    const rateScope = `${ctx.activeOrg?.orgId ?? "global"}:${ctx.user.id}`;
    const { decision } = checkAiExplainerRateLimit(rateScope);
    if (!decision.allowed) {
      return buildRateLimitExceededResponse(
        decision,
        "Too many compliance guardrail explanation requests. Wait before retrying."
      );
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await explainComplianceGuardrail(ctx, data, requestMeta);
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
