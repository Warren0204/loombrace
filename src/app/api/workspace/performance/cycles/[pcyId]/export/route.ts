import { NextResponse } from "next/server";
import { getVerifiedSessionContext } from "@/lib/authz";
import { UUID_PARAM_SCHEMA } from "@/modules/performance/schemas";
import { exportPerformanceCycleCsv } from "@/modules/performance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";

export async function GET(
  request: Request,
  context: { params: Promise<{ pcyId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { pcyId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(pcyId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_CYCLE_ID",
        "Performance cycle identifier must be a valid UUID."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const exported = await exportPerformanceCycleCsv(ctx, pcyId, meta);

    return new NextResponse(exported.csv, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exported.filename}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return handleModuleError(error);
  }
}
