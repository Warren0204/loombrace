import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";
import { outboxRetrySchema } from "@/modules/superadmin/schemas";
import { retrySuperadminOutboxJob } from "@/modules/superadmin/service";

const obxIdParamSchema = z.string().uuid();

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly obxId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { obxId } = await context.params;
    const parsedId = obxIdParamSchema.safeParse(obxId);
    if (!parsedId.success) {
      throw new ModuleError(
        400,
        "400_INVALID_OUTBOX_ID",
        "Invalid outbox job UUID parameter."
      );
    }

    const rawText = (await request.text()).trim();
    let bodyObj: unknown = {};
    if (rawText.length > 0) {
      try {
        bodyObj = JSON.parse(rawText);
      } catch {
        throw new ModuleError(
          400,
          "400_INVALID_JSON",
          "Request body must be valid JSON."
        );
      }
    }

    const parsedBody = outboxRetrySchema.safeParse(bodyObj);
    if (!parsedBody.success) {
      throw new ModuleError(
        400,
        "400_VALIDATION_FAILED",
        parsedBody.error.issues[0]?.message ?? "Invalid outbox retry payload."
      );
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const result = await retrySuperadminOutboxJob(
      ctx,
      parsedId.data,
      parsedBody.data,
      requestMeta
    );
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
