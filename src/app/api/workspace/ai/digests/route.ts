import { getVerifiedSessionContext } from "@/lib/authz";
import { listAnomalyDigestsQuerySchema } from "@/modules/ai-governance/schemas";
import { listAnomalyDigests } from "@/modules/ai-governance/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const parsed = listAnomalyDigestsQuerySchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      scope: url.searchParams.get("scope") ?? undefined,
      ouId: url.searchParams.get("ouId") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      throw new ModuleError(
        422,
        "422_INVALID_QUERY_PARAMETERS",
        parsed.error.issues[0]?.message ??
          "Invalid anomaly digest query parameters."
      );
    }

    const payload = await listAnomalyDigests(ctx, parsed.data);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
