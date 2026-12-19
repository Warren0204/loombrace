import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { deletePayrollAdjustment } from "@/modules/payroll/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function DELETE(
  request: Request,
  context: { params: Promise<{ prpId: string; praId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { prpId, praId } = await context.params;
    if (!UUID_PARAM.safeParse(prpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_PERIOD_ID",
        "Payroll period identifier must be a valid UUID."
      );
    }
    if (!UUID_PARAM.safeParse(praId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_ADJUSTMENT_ID",
        "Payroll adjustment identifier must be a valid UUID."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const result = await deletePayrollAdjustment(ctx, prpId, praId, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
