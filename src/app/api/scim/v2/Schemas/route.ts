import {
  authenticateScimRequest,
  getScimSchemas,
  handleScimError,
  scimJsonResponse,
} from "@/modules/sso-scim/scim-service";

export async function GET(request: Request) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: false });
    const payload = await getScimSchemas(scimCtx);
    return scimJsonResponse(payload, 200);
  } catch (error) {
    return handleScimError(error);
  }
}
