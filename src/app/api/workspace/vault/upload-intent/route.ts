import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { vaultUploadIntentSchema } from "@/modules/vault-201/schemas";
import { createVaultUploadIntent } from "@/modules/vault-201/vault-service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, vaultUploadIntentSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await createVaultUploadIntent(ctx, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
