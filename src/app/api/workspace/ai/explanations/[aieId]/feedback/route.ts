import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { submitExplanationFeedbackSchema } from "@/modules/ai-governance/schemas";
import { submitGuardrailExplanationFeedback } from "@/modules/ai-governance/service";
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
  context: { params: Promise<{ aieId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { aieId } = await context.params;
    if (!UUID_PARAM.safeParse(aieId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_EXPLANATION_ID",
        "Explanation identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(
      request,
      submitExplanationFeedbackSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await submitGuardrailExplanationFeedback(
      ctx,
      aieId,
      data,
      requestMeta
    );
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
