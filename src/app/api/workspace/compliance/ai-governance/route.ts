import { getVerifiedSessionContext } from "@/lib/authz";
import { toggleAiGovernanceSchema } from "@/modules/compliance/schemas";
import { toggleAiGovernance } from "@/modules/compliance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, toggleAiGovernanceSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await toggleAiGovernance(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
