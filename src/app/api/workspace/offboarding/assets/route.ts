import { getVerifiedSessionContext } from "@/lib/authz";
import { createAssetSchema } from "@/modules/offboarding/schemas";
import { createItAsset } from "@/modules/offboarding/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, createAssetSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createItAsset(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
