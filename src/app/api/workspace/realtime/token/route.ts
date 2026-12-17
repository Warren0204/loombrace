import type { z } from "zod";
import { getVerifiedSessionContext } from "@/lib/authz";
import {
  assertAllowedRealtimeOrigin,
  issueRealtimeTokenForSession,
} from "@/lib/providers/realtime";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";
import { realtimeTokenRequestSchema } from "@/modules/vault-201/schemas";

export async function POST(request: Request) {
  try {
    assertAllowedRealtimeOrigin(request);
    const ctx = await getVerifiedSessionContext(request.headers);

    const rawText = await request.text();
    let parsedInput: z.infer<typeof realtimeTokenRequestSchema> = {};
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
      const checked = realtimeTokenRequestSchema.safeParse(jsonBody);
      if (!checked.success) {
        throw new ModuleError(
          422,
          "422_INVALID_REQUEST_BODY",
          checked.error.issues[0]?.message ??
            "Invalid realtime token request payload."
        );
      }
      parsedInput = checked.data;
    }

    const payload = await issueRealtimeTokenForSession(ctx, {
      requestedChannels: parsedInput.requestedChannels,
    });
    return jsonSuccess(payload, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
