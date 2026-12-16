import { getVerifiedSessionContext } from "@/lib/authz";
import { listOperationalPresence } from "@/modules/attendance/service";
import { handleModuleError, jsonSuccess } from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const presence = await listOperationalPresence(ctx);
    return jsonSuccess(presence, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
