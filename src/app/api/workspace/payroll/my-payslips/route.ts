import { getVerifiedSessionContext } from "@/lib/authz";
import { listMyFinalizedPayslips } from "@/modules/payroll/service";
import { handleModuleError, jsonSuccess } from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const result = await listMyFinalizedPayslips(ctx);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
