import { getVerifiedSessionContext } from "@/lib/authz";
import { submitLeaveRequestSchema } from "@/modules/leave/schemas";
import { submitLeaveRequest } from "@/modules/leave/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, submitLeaveRequestSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await submitLeaveRequest(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
