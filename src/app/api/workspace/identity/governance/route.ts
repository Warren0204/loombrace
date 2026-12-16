import { getVerifiedSessionContext } from "@/lib/authz";
import { governanceActionSchema } from "@/modules/identity/schemas";
import { executeGovernanceAction } from "@/modules/identity/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, governanceActionSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await executeGovernanceAction(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
