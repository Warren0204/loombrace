import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  buildRateLimitExceededResponse,
  checkAiPrecheckRateLimit,
} from "@/lib/security/rate-limit";
import { runDocumentPrecheckSchema } from "@/modules/ai-governance/schemas";
import { runDocumentAiPrecheck } from "@/modules/ai-governance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

const UUID_PARAM = z.string().uuid();

async function assertEmptyOrStrictPrecheckBody(request: Request): Promise<void> {
  const rawText = (await request.text()).trim();
  if (!rawText) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ModuleError(
      422,
      "422_INVALID_JSON",
      "Request body must be valid JSON."
    );
  }
  const validated = runDocumentPrecheckSchema.safeParse(parsed);
  if (!validated.success) {
    throw new ModuleError(
      422,
      "422_INVALID_REQUEST_BODY",
      "Unexpected fields supplied to pre-boarding document pre-check endpoint."
    );
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ docId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { docId } = await context.params;
    if (!UUID_PARAM.safeParse(docId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_DOCUMENT_ID",
        "Document identifier must be a valid UUID."
      );
    }

    await assertEmptyOrStrictPrecheckBody(request);

    const rateScope = `${ctx.activeOrg?.orgId ?? "global"}:${ctx.user.id}`;
    const { decision } = checkAiPrecheckRateLimit(rateScope);
    if (!decision.allowed) {
      return buildRateLimitExceededResponse(
        decision,
        "Too many document legibility check requests. Wait before retrying."
      );
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await runDocumentAiPrecheck(ctx, docId, requestMeta, {
      preBoardingSelfOnly: true,
    });
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
