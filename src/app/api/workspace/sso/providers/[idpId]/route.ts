import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";
import { updateIdpSchema, UUID_PARAM_SCHEMA } from "@/modules/sso-scim/schemas";
import {
  deleteIdentityProvider,
  updateIdentityProvider,
} from "@/modules/sso-scim/service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ idpId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { idpId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(idpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_IDP_ID",
        "Identity provider identifier must be a valid UUID."
      );
    }
    const { data } = await parseStrictJson(request, updateIdpSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await updateIdentityProvider(ctx, idpId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ idpId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { idpId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(idpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_IDP_ID",
        "Identity provider identifier must be a valid UUID."
      );
    }
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await deleteIdentityProvider(ctx, idpId, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
