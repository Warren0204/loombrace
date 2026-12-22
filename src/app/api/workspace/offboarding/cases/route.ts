import { getVerifiedSessionContext } from "@/lib/authz";
import { createOffboardingCaseSchema } from "@/modules/offboarding/schemas";
import { createOffboardingCase } from "@/modules/offboarding/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      createOffboardingCaseSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await createOffboardingCase(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
