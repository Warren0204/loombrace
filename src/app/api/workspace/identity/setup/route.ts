import { getVerifiedSessionContext } from "@/lib/authz";
import { applyOrgSetupSchema } from "@/modules/identity/schemas";
import { applyOrgSetup } from "@/modules/identity/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, applyOrgSetupSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await applyOrgSetup(ctx, data, meta);
    return jsonSuccess(result, result.createdNewOrg ? 201 : 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
