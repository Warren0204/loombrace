import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { updatePreBoardingProfile } from "@/modules/vault-201/preboarding-service";
import { preBoardingProfileUpdateSchema } from "@/modules/vault-201/schemas";

export async function PATCH(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      preBoardingProfileUpdateSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await updatePreBoardingProfile(ctx, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
