import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";
import {
  samlAcsJsonSchema,
  UUID_PARAM_SCHEMA,
} from "@/modules/sso-scim/schemas";
import { completeSamlAcs } from "@/modules/sso-scim/service";

export async function POST(
  request: Request,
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

    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    let rawSamlResponse = "";

    if (contentType.includes("application/json")) {
      const { data } = await parseStrictJson(request, samlAcsJsonSchema);
      rawSamlResponse = data.SAMLResponse;
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      const formText = await request.text();
      if (Buffer.byteLength(formText, "utf8") > 120_000) {
        throw new ModuleError(
          422,
          "422_UNSAFE_SAML_XML",
          "SAML ACS form payload exceeds maximum allowed size."
        );
      }
      const params = new URLSearchParams(formText);
      rawSamlResponse = params.get("SAMLResponse") ?? "";
    } else {
      throw new ModuleError(
        415,
        "415_UNSUPPORTED_MEDIA_TYPE",
        "SAML ACS accepts application/x-www-form-urlencoded or application/json."
      );
    }

    if (!rawSamlResponse.trim()) {
      throw new ModuleError(
        422,
        "422_SAML_INVALID_RESPONSE",
        "Missing SAMLResponse payload."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const result = await completeSamlAcs(idpId, rawSamlResponse, meta);

    const response = jsonSuccess(
      {
        ok: true,
        email: result.email,
        orgId: result.orgId,
        aalLevel: result.session.aalLevel,
      },
      200
    );
    response.headers.append("Set-Cookie", result.session.setCookieHeader);
    return response;
  } catch (error) {
    return handleModuleError(error);
  }
}
