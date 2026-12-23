import { getVerifiedSessionContext } from "@/lib/authz";
import { listExplanationsQuerySchema } from "@/modules/ai-governance/schemas";
import { listGuardrailExplanations } from "@/modules/ai-governance/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const parsed = listExplanationsQuerySchema.safeParse({
      domain: url.searchParams.get("domain") ?? undefined,
      feedbackStatus: url.searchParams.get("feedbackStatus") ?? undefined,
      guardrailCode: url.searchParams.get("guardrailCode") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      throw new ModuleError(
        422,
        "422_INVALID_QUERY_PARAMETERS",
        parsed.error.issues[0]?.message ??
          "Invalid compliance explanation query parameters."
      );
    }

    const payload = await listGuardrailExplanations(ctx, parsed.data);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
