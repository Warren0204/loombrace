import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { createIdpSchema } from "@/modules/sso-scim/schemas";
import { createIdentityProvider } from "@/modules/sso-scim/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, createIdpSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createIdentityProvider(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
