import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { recoveryVerifyDnsSchema } from "@/modules/superadmin/schemas";
import { verifyRecoveryDnsLive } from "@/modules/superadmin/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, recoveryVerifyDnsSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await verifyRecoveryDnsLive(ctx, data, requestMeta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
