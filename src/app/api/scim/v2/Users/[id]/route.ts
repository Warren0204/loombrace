import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/modules/shared/http";
import { UUID_PARAM_SCHEMA } from "@/modules/sso-scim/schemas";
import {
  authenticateScimRequest,
  deleteScimUser,
  getScimUser,
  handleScimError,
  patchScimUser,
  replaceScimUser,
  scimJsonResponse,
  ScimProtocolError,
} from "@/modules/sso-scim/scim-service";

function assertValidUserId(id: string): void {
  if (!UUID_PARAM_SCHEMA.safeParse(id).success) {
    throw new ScimProtocolError(404, `SCIM User "${id}" not found.`);
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: false });
    const { id } = await context.params;
    assertValidUserId(id);
    const user = await getScimUser(scimCtx, id);
    return scimJsonResponse(user, 200);
  } catch (error) {
    return handleScimError(error);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: true });
    const { id } = await context.params;
    assertValidUserId(id);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ScimProtocolError(400, "Invalid JSON payload.", "invalidSyntax");
    }
    const updated = await replaceScimUser(scimCtx, id, body);
    return scimJsonResponse(updated, 200);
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
    assertValidUserId(id);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ScimProtocolError(400, "Invalid JSON payload.", "invalidSyntax");
    }
    const updated = await patchScimUser(scimCtx, id, body);
    return scimJsonResponse(updated, 200);
  } catch (error) {
    return handleScimError(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const scimCtx = await authenticateScimRequest(request, { write: true });
    const { id } = await context.params;
    assertValidUserId(id);
    await deleteScimUser(scimCtx, id);
    return new NextResponse(null, {
      status: 204,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return handleScimError(error);
  }
}
