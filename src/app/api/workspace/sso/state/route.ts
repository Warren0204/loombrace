import { getVerifiedSessionContext } from "@/lib/authz";
import { handleModuleError, jsonSuccess } from "@/modules/shared/http";
import { getEnterpriseSsoScimState } from "@/modules/sso-scim/service";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const state = await getEnterpriseSsoScimState(ctx);
    return jsonSuccess(state, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
