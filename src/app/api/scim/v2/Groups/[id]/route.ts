import { UUID_PARAM_SCHEMA } from "@/modules/sso-scim/schemas";
import {
  authenticateScimRequest,
  getScimGroup,
  handleScimError,
  patchScimGroup,
  scimJsonResponse,
  ScimProtocolError,
} from "@/modules/sso-scim/scim-service";

function assertValidGroupId(id: string): void {
  if (!UUID_PARAM_SCHEMA.safeParse(id).success) {
    throw new ScimProtocolError(404, `SCIM Group "${id}" not found.`);
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: false });
    const { id } = await context.params;
    assertValidGroupId(id);
    const group = await getScimGroup(scimCtx, id);
    return scimJsonResponse(group, 200);
  } catch (error) {
    return handleScimError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: true });
    const { id } = await context.params;
    assertValidGroupId(id);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ScimProtocolError(400, "Invalid JSON payload.", "invalidSyntax");
    }
    const updated = await patchScimGroup(scimCtx, id, body);
    return scimJsonResponse(updated, 200);
  } catch (error) {
    return handleScimError(error);
  }
}
