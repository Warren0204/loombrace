import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { approvePayrollPeriod } from "@/modules/payroll/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function POST(
  request: Request,
  context: { params: Promise<{ prpId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { prpId } = await context.params;
    if (!UUID_PARAM.safeParse(prpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_PERIOD_ID",
        "Payroll period identifier must be a valid UUID."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const result = await approvePayrollPeriod(ctx, prpId, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
