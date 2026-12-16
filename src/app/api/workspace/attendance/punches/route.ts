import { getVerifiedSessionContext } from "@/lib/authz";
import { attendancePunchSchema } from "@/modules/attendance/schemas";
import { recordAttendancePunch } from "@/modules/attendance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data, rawBody } = await parseStrictJson(
      request,
      attendancePunchSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await recordAttendancePunch(ctx, data, meta, rawBody);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
