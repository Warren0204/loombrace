import { getVerifiedSessionContext } from "@/lib/authz";
import { listHandbookQueriesQuerySchema } from "@/modules/ai-governance/schemas";
import { listHandbookQueries } from "@/modules/ai-governance/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const parsed = listHandbookQueriesQuerySchema.safeParse({
      flaggedOnly: url.searchParams.get("flaggedOnly") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      throw new ModuleError(
        422,
        "422_INVALID_QUERY_PARAMETERS",
        parsed.error.issues[0]?.message ??
          "Invalid handbook query filter parameters."
      );
    }

    const payload = await listHandbookQueries(ctx, parsed.data);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
