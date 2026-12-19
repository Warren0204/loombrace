import { NextResponse } from "next/server";
import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { payrollExportTypeSchema } from "@/modules/payroll/schemas";
import { exportPayrollPeriodCsv } from "@/modules/payroll/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function GET(
  request: Request,
  context: { params: Promise<{ prpId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { prpId } = await context.params;
    if (!UUID_PARAM.safeParse(prpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_PERIOD_ID",
        "Payroll period identifier must be a valid UUID."
      );
    }

    const url = new URL(request.url);
    const rawType = url.searchParams.get("type")?.trim() ?? "register";
    const parsedType = payrollExportTypeSchema.safeParse(rawType);
    if (!parsedType.success) {
      throw new ModuleError(
        422,
        "422_INVALID_EXPORT_TYPE",
        "Export type must be one of: register, bank, sss, philhealth, pagibig, bir."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const exported = await exportPayrollPeriodCsv(
      ctx,
      prpId,
      parsedType.data,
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
