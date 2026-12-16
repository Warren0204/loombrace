import { getVerifiedSessionContext } from "@/lib/authz";
import { handleModuleError, jsonSuccess } from "@/modules/shared/http";
import { loadWorkspaceBootstrapState } from "@/modules/workspace/bootstrap";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const payload = await loadWorkspaceBootstrapState(ctx);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
