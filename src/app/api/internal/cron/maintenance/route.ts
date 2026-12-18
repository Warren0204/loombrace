import { NextResponse } from "next/server";
import { z } from "zod";
import {
  cronAuthErrorResponse,
  verifyCronAuthorization,
} from "@/lib/security/cron-auth";
import { runCronMaintenanceWorker } from "@/modules/compliance/cron-workers";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

const optionalOrgIdSchema = z.string().uuid();

function parseOptionalOrgIdFilter(request: Request): string | undefined {
  const raw = new URL(request.url).searchParams.get("orgId")?.trim();
  if (!raw) {
    return undefined;
  }
  const parsed = optionalOrgIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ModuleError(
      422,
      "422_INVALID_ORG_ID",
      "Query parameter orgId must be a valid UUID."
    );
  }
  return parsed.data;
}

async function handleCronMaintenanceRequest(
  request: Request
): Promise<NextResponse> {
  const authCheck = verifyCronAuthorization(request);
  if (!authCheck.ok) {
    return cronAuthErrorResponse(authCheck);
  }

  try {
    const onlyOrgId = parseOptionalOrgIdFilter(request);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const summary = await runCronMaintenanceWorker({
      requestMeta,
      onlyOrgId,
    });
    return jsonSuccess(summary, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleCronMaintenanceRequest(request);
}

export async function GET(request: Request): Promise<NextResponse> {
  return handleCronMaintenanceRequest(request);
}
