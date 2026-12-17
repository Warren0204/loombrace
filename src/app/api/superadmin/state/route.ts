import { getVerifiedSessionContext } from "@/lib/authz";
import { handleModuleError, jsonSuccess } from "@/modules/shared/http";
import { loadSuperadminControlPlaneState } from "@/modules/superadmin/service";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const data = await loadSuperadminControlPlaneState(ctx);
    return jsonSuccess(data, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
