import { getVerifiedSessionContext } from "@/lib/authz";
import { adjustLeaveBalanceSchema } from "@/modules/leave/schemas";
import { adjustLeaveBalances } from "@/modules/leave/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, adjustLeaveBalanceSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await adjustLeaveBalances(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
