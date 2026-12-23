import { getVerifiedSessionContext } from "@/lib/authz";
import {
  buildRateLimitExceededResponse,
  checkAiDigestRateLimit,
} from "@/lib/security/rate-limit";
import { generateAnomalyDigestSchema } from "@/modules/ai-governance/schemas";
import { generateAnomalyDigest } from "@/modules/ai-governance/service";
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
      generateAnomalyDigestSchema
    );

    const rateScope = `${ctx.activeOrg?.orgId ?? "global"}:${ctx.user.id}`;
    const { decision } = checkAiDigestRateLimit(rateScope);
    if (!decision.allowed) {
      return buildRateLimitExceededResponse(
        decision,
        "Too many anomaly digest generation requests. Wait before retrying."
      );
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await generateAnomalyDigest(ctx, data, requestMeta);
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
