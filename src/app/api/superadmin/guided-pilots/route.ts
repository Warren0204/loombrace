import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { guidedPilotProvisionSchema } from "@/modules/superadmin/schemas";
import { provisionGuidedPilotTenant } from "@/modules/superadmin/service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, guidedPilotProvisionSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await provisionGuidedPilotTenant(ctx, data, requestMeta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
