import { getVerifiedSessionContext } from "@/lib/authz";
import {
  createSecurityIncidentSchema,
  updateSecurityIncidentSchema,
} from "@/modules/compliance/schemas";
import {
  createSecurityIncident,
  updateSecurityIncident,
} from "@/modules/compliance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      createSecurityIncidentSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createSecurityIncident(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      updateSecurityIncidentSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await updateSecurityIncident(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
