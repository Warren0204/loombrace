import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { publishHandbookDocumentSchema } from "@/modules/ai-governance/schemas";
import { publishHandbookDocument } from "@/modules/ai-governance/service";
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
  context: { params: Promise<{ ahdId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { ahdId } = await context.params;
    if (!UUID_PARAM.safeParse(ahdId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_HANDBOOK_ID",
        "Handbook document identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(
      request,
      publishHandbookDocumentSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await publishHandbookDocument(ctx, ahdId, data, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
