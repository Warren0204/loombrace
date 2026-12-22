import { getVerifiedSessionContext } from "@/lib/authz";
import {
  completeCaseSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/offboarding/schemas";
import { completeOffboardingCase } from "@/modules/offboarding/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(
  request: Request,
  context: { params: Promise<{ ofbId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { ofbId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(ofbId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_CASE_ID",
        "Offboarding case identifier must be a valid UUID."
      );
    }

    await parseStrictJson(request, completeCaseSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await completeOffboardingCase(ctx, ofbId, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
