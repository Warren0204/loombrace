import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";
import {
  buildRateLimitExceededResponse,
  checkAuthPostRateLimit,
} from "@/lib/security/rate-limit";

const betterAuthHandlers = toNextJsHandler(auth);

export const GET = betterAuthHandlers.GET;

export async function POST(request: Request): Promise<Response> {
  const rateLimit = checkAuthPostRateLimit(request);
  if (rateLimit && !rateLimit.decision.allowed) {
    return buildRateLimitExceededResponse(rateLimit.decision);
  }
  return betterAuthHandlers.POST(request);
}
