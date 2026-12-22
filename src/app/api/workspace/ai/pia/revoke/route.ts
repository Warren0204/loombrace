import { getVerifiedSessionContext } from "@/lib/authz";
import { revokeAiPiaSchema } from "@/modules/ai-governance/schemas";
import { revokeAiPia } from "@/modules/ai-governance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, revokeAiPiaSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await revokeAiPia(ctx, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
