import { getVerifiedSessionContext } from "@/lib/authz";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";
import { createItProvisioningTicket } from "@/modules/vault-201/onboarding-service";
import { onboardingItTicketSchema } from "@/modules/vault-201/schemas";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, onboardingItTicketSchema);
    const requestMeta = extractTrustedRequestMeta(request.headers);
    const payload = await createItProvisioningTicket(ctx, data, requestMeta);
    return jsonSuccess(payload, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
