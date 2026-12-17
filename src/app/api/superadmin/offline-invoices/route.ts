import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { offlineInvoiceActivationSchema } from "@/modules/superadmin/schemas";
import { activateOfflineInvoiceForTenant } from "@/modules/superadmin/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      offlineInvoiceActivationSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await activateOfflineInvoiceForTenant(ctx, data, requestMeta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
