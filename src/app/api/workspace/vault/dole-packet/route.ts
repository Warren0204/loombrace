import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";
import { vaultDolePacketSchema } from "@/modules/vault-201/schemas";
import { generateDoleCompliancePacket } from "@/modules/vault-201/vault-service";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const rawText = await request.text();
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
      const checked = vaultDolePacketSchema.safeParse(jsonBody);
      if (!checked.success) {
        throw new ModuleError(
          422,
          "422_INVALID_REQUEST_BODY",
          checked.error.issues[0]?.message ?? "Invalid DOLE packet payload."
        );
      }
    }

    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await generateDoleCompliancePacket(ctx, requestMeta);
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
