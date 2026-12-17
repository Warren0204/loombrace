import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { recoveryIssueTokenSchema } from "@/modules/superadmin/schemas";
import { issueRecoveryDnsTokenLive } from "@/modules/superadmin/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, recoveryIssueTokenSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await issueRecoveryDnsTokenLive(ctx, data.orgId, requestMeta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
