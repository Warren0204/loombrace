import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { invitePreBoardingHire } from "@/modules/vault-201/onboarding-service";
import { onboardingInviteSchema } from "@/modules/vault-201/schemas";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, onboardingInviteSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await invitePreBoardingHire(ctx, data, requestMeta);
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
