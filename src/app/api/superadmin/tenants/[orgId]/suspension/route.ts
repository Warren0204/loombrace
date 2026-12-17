import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";
import { tenantSuspensionSchema } from "@/modules/superadmin/schemas";
import { toggleTenantSuspensionLive } from "@/modules/superadmin/service";

const orgIdParamSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { readonly params: Promise<{ readonly orgId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { orgId } = await context.params;
    const parsedId = orgIdParamSchema.safeParse(orgId);
    if (!parsedId.success) {
      throw new ModuleError(
        400,
        "400_INVALID_ORG_ID",
        "Invalid organization UUID parameter."
      );
    }

    const { data } = await parseStrictJson(request, tenantSuspensionSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await toggleTenantSuspensionLive(
      ctx,
      parsedId.data,
      data,
      requestMeta
    );
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
