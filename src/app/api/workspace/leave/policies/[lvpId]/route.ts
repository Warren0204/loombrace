import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { updateLeavePolicySchema } from "@/modules/leave/schemas";
import { updateLeavePolicy } from "@/modules/leave/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ lvpId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { lvpId } = await context.params;
    if (!UUID_PARAM.safeParse(lvpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_POLICY_ID",
        "Leave policy identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, updateLeavePolicySchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await updateLeavePolicy(ctx, lvpId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
