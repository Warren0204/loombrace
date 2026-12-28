import { getVerifiedSessionContext } from "@/lib/authz";
import {
  createHandbookDocumentSchema,
  listHandbookDocumentsQuerySchema,
} from "@/modules/ai-governance/schemas";
import {
  createHandbookDocument,
  listHandbookDocuments,
} from "@/modules/ai-governance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const parsed = listHandbookDocumentsQuerySchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      audienceScope: url.searchParams.get("audienceScope") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      throw new ModuleError(
        422,
        "422_INVALID_QUERY_PARAMETERS",
        parsed.error.issues[0]?.message ??
          "Invalid handbook document query parameters."
      );
    }

    const payload = await listHandbookDocuments(ctx, parsed.data);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      createHandbookDocumentSchema
    );
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await createHandbookDocument(ctx, data, requestMeta);
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
