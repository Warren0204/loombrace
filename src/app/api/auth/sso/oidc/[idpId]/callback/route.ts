import { OIDC_TX_COOKIE_NAME } from "@/lib/workspace/sso-scim-engine";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";
import { UUID_PARAM_SCHEMA } from "@/modules/sso-scim/schemas";
import { completeOidcCallback } from "@/modules/sso-scim/service";
import {
  buildClearCookieHeader,
  extractCookieValueFromHeader,
} from "@/modules/sso-scim/session-mint";

export async function GET(
  request: Request,
  context: { params: Promise<{ idpId: string }> }
) {
  const clearTxCookie = buildClearCookieHeader(OIDC_TX_COOKIE_NAME);
  try {
    const { idpId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(idpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_IDP_ID",
        "Identity provider identifier must be a valid UUID."
      );
    }

    const url = new URL(request.url);
    const code = url.searchParams.get("code")?.trim() ?? "";
    const state = url.searchParams.get("state")?.trim() ?? "";
    if (!code || !state) {
      throw new ModuleError(
        400,
        "400_OIDC_CALLBACK_PARAMS_MISSING",
        "OIDC callback requires both code and state query parameters."
      );
    }

    const txCookieValue = extractCookieValueFromHeader(
      request.headers.get("cookie"),
      OIDC_TX_COOKIE_NAME
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await completeOidcCallback(
      idpId,
      { code, state, txCookieValue },
      meta
    );

    const response = jsonSuccess(
      {
        ok: true,
        email: result.email,
        orgId: result.orgId,
        aalLevel: result.session.aalLevel,
      },
      200
    );
    response.headers.append("Set-Cookie", result.clearTxCookieHeader);
    response.headers.append("Set-Cookie", result.session.setCookieHeader);
    return response;
  } catch (error) {
    const response = handleModuleError(error);
    response.headers.append("Set-Cookie", clearTxCookie);
    return response;
  }
}
