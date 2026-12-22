import { NextResponse } from "next/server";
import { getVerifiedSessionContext } from "@/lib/authz";
import { offboardingExportTypeSchema } from "@/modules/offboarding/schemas";
import { exportOffboardingCsv } from "@/modules/offboarding/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const rawType = url.searchParams.get("type")?.trim() ?? "clearances";

    const parsedType = offboardingExportTypeSchema.safeParse(rawType);
    if (!parsedType.success) {
      throw new ModuleError(
        422,
        "422_INVALID_EXPORT_TYPE",
        "type must be one of: clearances, assets."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const exported = await exportOffboardingCsv(ctx, parsedType.data, meta);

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
