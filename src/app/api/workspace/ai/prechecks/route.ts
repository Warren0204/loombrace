import { getVerifiedSessionContext } from "@/lib/authz";
import { listPrechecksQuerySchema } from "@/modules/ai-governance/schemas";
import { listAiDocumentPrechecks } from "@/modules/ai-governance/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const parsed = listPrechecksQuerySchema.safeParse({
      docId: url.searchParams.get("docId") ?? undefined,
      decision: url.searchParams.get("decision") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      throw new ModuleError(
        422,
        "422_INVALID_QUERY_PARAMETERS",
        parsed.error.issues[0]?.message ?? "Invalid pre-check query parameters."
      );
    }

    const payload = await listAiDocumentPrechecks(ctx, parsed.data);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
