import { getVerifiedSessionContext } from "@/lib/authz";
import { attendancePolicyActionSchema } from "@/modules/attendance/schemas";
import { executeAttendancePolicyAction } from "@/modules/attendance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, attendancePolicyActionSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await executeAttendancePolicyAction(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
