import { getVerifiedSessionContext } from "@/lib/authz";
import { verifyDomainTxtSchema } from "@/modules/identity/schemas";
import { verifyOrgDomainTxt } from "@/modules/identity/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, verifyDomainTxtSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await verifyOrgDomainTxt(ctx, data.hostname, meta);
    return jsonSuccess(result, result.ok ? 200 : 422);
  } catch (error) {
    return handleModuleError(error);
  }
}
