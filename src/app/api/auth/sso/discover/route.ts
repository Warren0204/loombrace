import {
  buildRateLimitExceededResponse,
  checkAuthPostRateLimit,
} from "@/lib/security/rate-limit";
import {
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { ssoDiscoverSchema } from "@/modules/sso-scim/schemas";
import { discoverSsoByEmail } from "@/modules/sso-scim/service";

export async function POST(request: Request) {
  try {
    const rateLimit = checkAuthPostRateLimit(request, "auth:sso-discover");
    if (rateLimit && !rateLimit.decision.allowed) {
      return buildRateLimitExceededResponse(rateLimit.decision);
    }

    const { data } = await parseStrictJson(request, ssoDiscoverSchema);
    const result = await discoverSsoByEmail(data.email);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
