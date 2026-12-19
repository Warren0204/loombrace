import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { finalizePayrollPeriodSchema } from "@/modules/payroll/schemas";
import { finalizePayrollPeriod } from "@/modules/payroll/service";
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
      finalizePayrollPeriodSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await finalizePayrollPeriod(ctx, prpId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
