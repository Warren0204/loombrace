import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";
import { archivePurgeSchema } from "@/modules/superadmin/schemas";
import { triggerSuperadminArchivePurge } from "@/modules/superadmin/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const rawText = (await request.text()).trim();
    if (rawText.length > 0) {
      let bodyObj: unknown;
      try {
        bodyObj = JSON.parse(rawText);
      } catch {
        throw new ModuleError(
          400,
          "400_INVALID_JSON",
          "Request body must be valid JSON."
        );
      }
      const parsed = archivePurgeSchema.safeParse(bodyObj);
      if (!parsed.success) {
        throw new ModuleError(
          400,
          "400_VALIDATION_FAILED",
          "Unexpected properties in archive purge request body."
        );
      }
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await triggerSuperadminArchivePurge(ctx, requestMeta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
