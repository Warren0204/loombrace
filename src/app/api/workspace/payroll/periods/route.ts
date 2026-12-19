import { getVerifiedSessionContext } from "@/lib/authz";
import { createPayrollPeriodSchema } from "@/modules/payroll/schemas";
import { createPayrollPeriod } from "@/modules/payroll/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, createPayrollPeriodSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createPayrollPeriod(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
