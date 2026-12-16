import { getVerifiedSessionContext } from "@/lib/authz";
import { asirYearQuerySchema } from "@/modules/compliance/schemas";
import { exportDbnmsAsirPacket } from "@/modules/compliance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const rawYear =
      url.searchParams.get("year") ?? String(new Date().getUTCFullYear());
    const parsedYear = asirYearQuerySchema.safeParse(rawYear);
    if (!parsedYear.success) {
      throw new ModuleError(
        422,
        "422_INVALID_REPORTING_YEAR",
        "Provide a valid four-digit reporting year (2020–2100)."
      );
    }

    const meta = extractTrustedRequestMeta(request.headers);
    const result = await exportDbnmsAsirPacket(ctx, parsedYear.data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
