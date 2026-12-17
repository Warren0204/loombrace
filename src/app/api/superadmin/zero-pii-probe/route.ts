import { NextResponse } from "next/server";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  NO_STORE_HEADERS,
  parseStrictJson,
} from "@/modules/shared/http";
import { zeroPiiProbeSchema } from "@/modules/superadmin/schemas";
import { probeSuperadminZeroPiiBoundary } from "@/modules/superadmin/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, zeroPiiProbeSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await probeSuperadminZeroPiiBoundary(ctx, data, requestMeta);
    return NextResponse.json(result, {
      status: 403,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return handleModuleError(error);
  }
}
