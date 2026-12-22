import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { decidePrecheckSchema } from "@/modules/ai-governance/schemas";
import { decideAiDocumentPrecheck } from "@/modules/ai-governance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function POST(
  request: Request,
  context: { params: Promise<{ aipId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { aipId } = await context.params;
    if (!UUID_PARAM.safeParse(aipId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_PRECHECK_ID",
        "Pre-check identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, decidePrecheckSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await decideAiDocumentPrecheck(ctx, aipId, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
