import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { upsertCompensationSchema } from "@/modules/payroll/schemas";
import { upsertEmployeeCompensation } from "@/modules/payroll/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function PUT(
  request: Request,
  context: { params: Promise<{ empId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { empId } = await context.params;
    if (!UUID_PARAM.safeParse(empId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_EMPLOYEE_ID",
        "Employee identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, upsertCompensationSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await upsertEmployeeCompensation(ctx, empId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
