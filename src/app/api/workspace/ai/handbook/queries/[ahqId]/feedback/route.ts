import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { submitHandbookFeedbackSchema } from "@/modules/ai-governance/schemas";
import { submitHandbookQueryFeedback } from "@/modules/ai-governance/service";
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
  context: { params: Promise<{ ahqId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { ahqId } = await context.params;
    if (!UUID_PARAM.safeParse(ahqId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_HANDBOOK_QUERY_ID",
        "Handbook query identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(
      request,
      submitHandbookFeedbackSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await submitHandbookQueryFeedback(
      ctx,
      ahqId,
      data,
      requestMeta
    );
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
