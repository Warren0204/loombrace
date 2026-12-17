import { getVerifiedSessionContext } from "@/lib/authz";
import { handleModuleError, jsonSuccess } from "@/modules/shared/http";
import { listVaultOverview } from "@/modules/vault-201/vault-service";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const payload = await listVaultOverview(ctx);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
