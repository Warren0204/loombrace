import {
  authenticateScimRequest,
  createScimGroup,
  handleScimError,
  listScimGroups,
  scimJsonResponse,
  ScimProtocolError,
} from "@/modules/sso-scim/scim-service";

export async function GET(request: Request) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: false });
    const url = new URL(request.url);
    const payload = await listScimGroups(scimCtx, url.searchParams);
    return scimJsonResponse(payload, 200);
  } catch (error) {
    return handleScimError(error);
  }
}

export async function POST(request: Request) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: true });
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ScimProtocolError(400, "Invalid JSON payload.", "invalidSyntax");
    }
    const created = await createScimGroup(scimCtx, body);
    return scimJsonResponse(created, 201);
  } catch (error) {
    return handleScimError(error);
  }
}
