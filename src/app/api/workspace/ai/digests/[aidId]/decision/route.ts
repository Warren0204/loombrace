import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { decideAnomalyDigestSchema } from "@/modules/ai-governance/schemas";
import { decideAnomalyDigest } from "@/modules/ai-governance/service";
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
  context: { params: Promise<{ aidId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { aidId } = await context.params;
    if (!UUID_PARAM.safeParse(aidId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_DIGEST_ID",
        "Anomaly digest identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, decideAnomalyDigestSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await decideAnomalyDigest(ctx, aidId, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
