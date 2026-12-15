import { NextResponse } from "next/server";
import {
  AuthzError,
  getVerifiedSessionContext,
  toSessionContextDto,
} from "@/lib/authz";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
} as const;

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    return NextResponse.json(toSessionContextDto(ctx), {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    if (error instanceof AuthzError) {
      return error.toResponse();
    }

    return NextResponse.json(
      {
        authenticated: false,
        code: "401_UNAUTHENTICATED",
        message: "Unable to resolve verified session context.",
      },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }
}
