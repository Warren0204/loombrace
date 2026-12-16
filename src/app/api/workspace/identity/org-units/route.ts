import { getVerifiedSessionContext } from "@/lib/authz";
import {
  archiveOrgUnitSchema,
  createOrgUnitSchema,
  renameOrgUnitSchema,
} from "@/modules/identity/schemas";
import {
  archiveOrgUnit,
  createOrgUnit,
  renameOrgUnit,
} from "@/modules/identity/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, createOrgUnitSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createOrgUnit(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, renameOrgUnitSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await renameOrgUnit(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, archiveOrgUnitSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await archiveOrgUnit(ctx, data.ouId, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
