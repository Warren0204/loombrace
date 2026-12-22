import { NextResponse } from "next/server";
import {
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";
import { UUID_PARAM_SCHEMA } from "@/modules/sso-scim/schemas";
import { beginOidcAuthorization } from "@/modules/sso-scim/service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ idpId: string }> }
) {
  try {
    const { idpId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(idpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_IDP_ID",
        "Identity provider identifier must be a valid UUID."
      );
    }

    const handshake = await beginOidcAuthorization(idpId);
    const response = NextResponse.redirect(handshake.redirectUrl, {
      status: 302,
      headers: NO_STORE_HEADERS,
    });
    response.headers.append("Set-Cookie", handshake.txSetCookieHeader);
    return response;
  } catch (error) {
    return handleModuleError(error);
  }
}
