import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { recoveryTransferSchema } from "@/modules/superadmin/schemas";
import { executeDualProofHostileRecoveryLive } from "@/modules/superadmin/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, recoveryTransferSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await executeDualProofHostileRecoveryLive(
      ctx,
      data,
      requestMeta
    );
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
