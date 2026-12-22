import { getVerifiedSessionContext } from "@/lib/authz";
import { getAiGovernanceState } from "@/modules/ai-governance/service";
import { handleModuleError, jsonSuccess } from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const payload = await getAiGovernanceState(ctx);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
