import { getVerifiedSessionContext } from "@/lib/authz";
import {
  executeKillSwitchSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/offboarding/schemas";
import { executeOffboardingKillSwitch } from "@/modules/offboarding/service";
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

    const { data } = await parseStrictJson(request, executeKillSwitchSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await executeOffboardingKillSwitch(ctx, ofbId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
