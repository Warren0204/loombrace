import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { completePreBoardingUpload } from "@/modules/vault-201/preboarding-service";
import { preBoardingUploadCompleteSchema } from "@/modules/vault-201/schemas";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      preBoardingUploadCompleteSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await completePreBoardingUpload(ctx, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
