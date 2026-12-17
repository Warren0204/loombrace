import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { createPreBoardingUploadIntent } from "@/modules/vault-201/preboarding-service";
import { preBoardingUploadIntentSchema } from "@/modules/vault-201/schemas";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      preBoardingUploadIntentSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await createPreBoardingUploadIntent(ctx, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
