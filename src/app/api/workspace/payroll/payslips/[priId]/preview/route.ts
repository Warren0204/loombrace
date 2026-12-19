import { NextResponse } from "next/server";
import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import { streamPayslipPdfPreview } from "@/modules/payroll/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

export async function GET(
  request: Request,
  context: { params: Promise<{ priId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { priId } = await context.params;
    if (!UUID_PARAM.safeParse(priId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_PAYSLIP_ID",
        "Payslip identifier must be a valid UUID."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const pdf = await streamPayslipPdfPreview(ctx, priId, meta);

    return new NextResponse(new Uint8Array(pdf.buffer), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${pdf.fileName}"`,
        "X-Content-Type-Options": "nosniff",
        "X-Payslip-Sha256": pdf.sha256Hex,
      },
    });
  } catch (error) {
    return handleModuleError(error);
  }
}
