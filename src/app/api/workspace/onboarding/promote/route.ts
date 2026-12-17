import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { promotePreBoardingHire } from "@/modules/vault-201/onboarding-service";
import { onboardingPromoteSchema } from "@/modules/vault-201/schemas";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, onboardingPromoteSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await promotePreBoardingHire(ctx, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
