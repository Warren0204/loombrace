import { NextResponse } from "next/server";
import { auth, verifyTotpWithReplayGuard } from "@/lib/auth";
import {
  buildRateLimitExceededResponse,
  checkAuthPostRateLimit,
} from "@/lib/security/rate-limit";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
} as const;

export async function POST(request: Request) {
  const rateLimit = checkAuthPostRateLimit(request, "auth:totp");
  if (rateLimit && !rateLimit.decision.allowed) {
    return buildRateLimitExceededResponse(rateLimit.decision);
  }

  const sessionResult = await auth.api.getSession({
    headers: request.headers,
  });

  if (!sessionResult?.session || !sessionResult.user) {
    return NextResponse.json(
      {
        ok: false,
        code: "401_UNAUTHENTICATED",
        message: "Sign in before verifying an authenticator code.",
      },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        ok: false,
        code: "422_INVALID_TOTP_FORMAT",
        message: "Request body must be valid JSON containing a 6-digit code.",
      },
      { status: 422, headers: NO_STORE_HEADERS }
    );
  }

  const code =
    body &&
    typeof body === "object" &&
    "code" in body &&
    typeof (body as { code?: unknown }).code === "string"
      ? (body as { code: string }).code
      : "";

  const result = await verifyTotpWithReplayGuard(sessionResult.user.id, code, {
    sessionToken: sessionResult.session.token,
    refreshSessionFreshness: true,
  });

  return NextResponse.json(result, {
    status: result.httpStatus,
    headers: NO_STORE_HEADERS,
  });
}
