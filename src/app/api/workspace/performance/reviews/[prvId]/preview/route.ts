import { NextResponse } from "next/server";
import { getVerifiedSessionContext } from "@/lib/authz";
import { UUID_PARAM_SCHEMA } from "@/modules/performance/schemas";
import { streamPerformanceReviewPdfPreview } from "@/modules/performance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";

export async function GET(
  request: Request,
  context: { params: Promise<{ prvId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { prvId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(prvId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_REVIEW_ID",
        "Performance review identifier must be a valid UUID."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const pdf = await streamPerformanceReviewPdfPreview(ctx, prvId, meta);

    return new NextResponse(new Uint8Array(pdf.buffer), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${pdf.fileName}"`,
        "X-Content-Type-Options": "nosniff",
        "X-Review-Sha256": pdf.sha256Hex,
      },
    });
  } catch (error) {
    return handleModuleError(error);
  }
}
