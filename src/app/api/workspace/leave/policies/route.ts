import { getVerifiedSessionContext } from "@/lib/authz";
import { createLeavePolicySchema } from "@/modules/leave/schemas";
import { createLeavePolicy } from "@/modules/leave/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, createLeavePolicySchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createLeavePolicy(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
