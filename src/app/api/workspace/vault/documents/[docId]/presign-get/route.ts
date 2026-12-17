import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";
import { vaultPresignGetSchema } from "@/modules/vault-201/schemas";
import { presignVaultDocumentDownload } from "@/modules/vault-201/vault-service";

const UUID_PARAM = z.string().uuid();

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

    const rawText = await request.text();
    let parsedInput: z.infer<typeof vaultPresignGetSchema> = {};
    if (rawText.trim().length > 0) {
      let jsonBody: unknown;
      try {
        jsonBody = JSON.parse(rawText);
      } catch {
        throw new ModuleError(
          422,
          "422_INVALID_JSON",
          "Request body must be valid JSON."
        );
      }
      const checked = vaultPresignGetSchema.safeParse(jsonBody);
      if (!checked.success) {
        throw new ModuleError(
          422,
          "422_INVALID_REQUEST_BODY",
          checked.error.issues[0]?.message ?? "Invalid presign request payload."
        );
      }
      parsedInput = checked.data;
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await presignVaultDocumentDownload(
      ctx,
      docId,
      parsedInput,
      requestMeta
    );
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
