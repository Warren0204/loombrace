import { getVerifiedSessionContext } from "@/lib/authz";
import { probeProbationLockSchema } from "@/modules/probation/schemas";
import { probeLockedCriteriaImmutability } from "@/modules/probation/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, probeProbationLockSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await probeLockedCriteriaImmutability(ctx, data.pplId, meta);
    return jsonSuccess(result, result.httpStatus);
  } catch (error) {
    return handleModuleError(error);
  }
}
