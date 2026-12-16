import { NextResponse } from "next/server";
import { getVerifiedSessionContext } from "@/lib/authz";
import { exportPayrollDtrCsv } from "@/modules/attendance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const periodStart = url.searchParams.get("periodStart")?.trim() || undefined;
    const periodEnd = url.searchParams.get("periodEnd")?.trim() || undefined;

    if (periodStart && !ISO_DATE_RE.test(periodStart)) {
      throw new ModuleError(
        422,
        "422_INVALID_PERIOD_START",
        "periodStart must be formatted as YYYY-MM-DD."
      );
    }
    if (periodEnd && !ISO_DATE_RE.test(periodEnd)) {
      throw new ModuleError(
        422,
        "422_INVALID_PERIOD_END",
        "periodEnd must be formatted as YYYY-MM-DD."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const exported = await exportPayrollDtrCsv(
      ctx,
      { periodStart, periodEnd },
      meta
    );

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
