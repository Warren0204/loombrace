import { getVerifiedSessionContext } from "@/lib/authz";
import {
  clearanceDepartmentParamSchema,
  updateClearanceSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/offboarding/schemas";
import { updateOffboardingClearance } from "@/modules/offboarding/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ ofbId: string; department: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { ofbId, department } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(ofbId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_CASE_ID",
        "Offboarding case identifier must be a valid UUID."
      );
    }

    const parsedDept = clearanceDepartmentParamSchema.safeParse(
      department.trim().toUpperCase()
    );
    if (!parsedDept.success) {
      throw new ModuleError(
        422,
        "422_INVALID_CLEARANCE_DEPARTMENT",
        "department must be one of: IT_ASSETS, FINANCE, MANAGER_HANDOVER, HR_DOCUMENTS."
      );
    }

    const { data } = await parseStrictJson(request, updateClearanceSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await updateOffboardingClearance(
      ctx,
      ofbId,
      parsedDept.data,
      data,
      meta
    );
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
