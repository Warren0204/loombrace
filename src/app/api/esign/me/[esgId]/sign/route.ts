import { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
  parseStrictJson,
} from "@/modules/shared/http";
import { signPreBoardingEnvelope } from "@/modules/vault-201/preboarding-service";
import { vaultEsignSignSchema } from "@/modules/vault-201/schemas";

const UUID_PARAM = z.string().uuid();

export async function POST(
  request: Request,
  context: { params: Promise<{ esgId: string }> }
) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { esgId } = await context.params;
    if (!UUID_PARAM.safeParse(esgId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_ENVELOPE_ID",
        "Envelope identifier must be a valid UUID."
      );
    }

    const { data } = await parseStrictJson(request, vaultEsignSignSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await signPreBoardingEnvelope(
      ctx,
      esgId,
      data,
      requestMeta
    );
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
