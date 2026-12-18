import { NextResponse } from "next/server";
import { getSqlClient } from "@/db";
import {
  cronAuthErrorResponse,
  verifyCronAuthorization,
} from "@/lib/security/cron-auth";
import { NO_STORE_HEADERS } from "@/modules/shared/http";

/**
 * Production Liveness & Readiness Probe (`GET /api/health`):
 * - Default shallow mode: returns `200` without touching PostgreSQL so uptime
 *   monitors never wake Neon Free from idle auto-suspend.
 * - Deep readiness mode (`?check=db`, protected by constant-time `CRON_SECRET`
 *   Bearer auth): executes a lightweight `SELECT 1` and verifies `loombrace_app`
 *   role hardening (`rolbypassrls = false AND rolsuper = false AND rolcanlogin = false`),
 *   never leaking DSNs or stack traces.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const timestampUtc = new Date().toISOString();
  const checkMode = new URL(request.url).searchParams.get("check")?.trim().toLowerCase();

  if (checkMode !== "db") {
    return NextResponse.json(
      {
        ok: true,
        status: "ok",
        service: "loombrace",
        timestampUtc,
      },
      {
        status: 200,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  const authCheck = verifyCronAuthorization(request);
  if (!authCheck.ok) {
    return cronAuthErrorResponse(authCheck);
  }

  try {
    const sqlClient = getSqlClient();
    const rows = await sqlClient<
      Array<{
        alive: number | string | null;
        rls_role_hardened: boolean | null;
      }>
    >`
      SELECT
        1 AS alive,
        (
          SELECT (rolbypassrls = false AND rolsuper = false AND rolcanlogin = false)
          FROM pg_roles
          WHERE rolname = 'loombrace_app'
          LIMIT 1
        ) AS rls_role_hardened
    `;

    const row = rows[0];
    const alive = Number(row?.alive ?? 0) === 1;
    const rlsRoleHardened = row?.rls_role_hardened === true;

    if (!alive || !rlsRoleHardened) {
      return NextResponse.json(
        {
          ok: false,
          status: "degraded",
          service: "loombrace",
          code: "503_RLS_ROLE_MISCONFIGURED",
          db: alive ? "ready" : "unavailable",
          rlsRoleHardened,
          timestampUtc,
        },
        {
          status: 503,
          headers: NO_STORE_HEADERS,
        }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        status: "ok",
        service: "loombrace",
        db: "ready",
        rlsRoleHardened: true,
        timestampUtc,
      },
      {
        status: 200,
        headers: NO_STORE_HEADERS,
      }
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        status: "degraded",
        service: "loombrace",
        code: "503_DATABASE_UNAVAILABLE",
        db: "unavailable",
        rlsRoleHardened: false,
        timestampUtc,
      },
      {
        status: 503,
        headers: NO_STORE_HEADERS,
      }
    );
  }
}
