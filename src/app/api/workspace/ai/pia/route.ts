import { getVerifiedSessionContext } from "@/lib/authz";
import { activateAiPiaSchema } from "@/modules/ai-governance/schemas";
import { activateAiPia } from "@/modules/ai-governance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, activateAiPiaSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await activateAiPia(ctx, data, requestMeta);
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
