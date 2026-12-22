import { getVerifiedSessionContext } from "@/lib/authz";
import {
  updateAssetSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/offboarding/schemas";
import { updateItAsset } from "@/modules/offboarding/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ astId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { astId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(astId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_ASSET_ID",
        "IT asset identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, updateAssetSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await updateItAsset(ctx, astId, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
