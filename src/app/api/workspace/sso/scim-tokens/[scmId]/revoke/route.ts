import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";
import {
  revokeScimTokenSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/sso-scim/schemas";
import { revokeScimToken } from "@/modules/sso-scim/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ scmId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { scmId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(scmId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_SCIM_TOKEN_ID",
        "SCIM token identifier must be a valid UUID."
      );
    }
    await parseStrictJson(request, revokeScimTokenSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await revokeScimToken(ctx, scmId, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
