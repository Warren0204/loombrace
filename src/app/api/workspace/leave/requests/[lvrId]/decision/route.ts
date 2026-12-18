import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { decideLeaveRequestSchema } from "@/modules/leave/schemas";
import { decideLeaveRequest } from "@/modules/leave/service";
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
  context: { params: Promise<{ lvrId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { lvrId } = await context.params;
    if (!UUID_PARAM.safeParse(lvrId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_REQUEST_ID",
        "Leave request identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, decideLeaveRequestSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await decideLeaveRequest(ctx, lvrId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
