import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";
import { vaultEnfArchiveSchema } from "@/modules/vault-201/schemas";
import { archiveVaultEnfDocument } from "@/modules/vault-201/vault-service";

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

    const { data } = await parseStrictJson(request, vaultEnfArchiveSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await archiveVaultEnfDocument(
      ctx,
      docId,
      data,
      requestMeta
    );
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
