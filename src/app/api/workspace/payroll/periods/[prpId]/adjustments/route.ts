import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { createPayrollAdjustmentSchema } from "@/modules/payroll/schemas";
import { addPayrollAdjustment } from "@/modules/payroll/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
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

    const { data } = await parseStrictJson(
      request,
      createPayrollAdjustmentSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await addPayrollAdjustment(ctx, prpId, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
