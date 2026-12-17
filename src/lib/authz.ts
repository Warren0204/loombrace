import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { headers as nextHeaders } from "next/headers";
import { NextResponse } from "next/server";
import { db, getDb, type LoombraceTx } from "@/db";
import { sessions, users } from "@/db/schema/01-auth";
import {
  organizationEntitlements,
  organizations,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  membershipGroupScopes,
  organizationMemberships,
  orgUnits,
  permissionGroups,
} from "@/db/schema/03-identity-org";
import { withTenantContext } from "@/db/tenant-context";
import { auth, SESSION_FRESH_AGE_SECONDS } from "@/lib/auth";
import type { WorkspaceCapabilityKey } from "@/lib/fixtures/workspace-org";
import {
  attemptSuperadminTenantPiiAccess,
  evaluateSuperadminAccess,
} from "@/lib/superadmin/control-plane";
import { canResolveDtrException } from "@/lib/workspace/operations-engine";
import { validateScopeAssignment } from "@/lib/workspace/org-governance";
import { evaluatePreBoardingEndpointAccess } from "@/lib/workspace/preboarding";
import {
  evaluateRouteAccess,
  getAuthorizedSidebarNav,
  type ActiveMemberContext,
  type AuthorizedOuScope,
  type TeamScopeMode,
  type WorkspaceHomeRoute,
} from "@/lib/workspace/team-access";

const PRIVILEGED_MAX_IDLE_MINS = 60;
const DEFAULT_IDLE_MINS = 60;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AuthzErrorCode =
  | "401_UNAUTHENTICATED"
  | "401_SESSION_EXPIRED"
  | "401_SESSION_IDLE_EXPIRED"
  | "401_MEMBERSHIP_INACTIVE"
  | "403_AAL2_MFA_REQUIRED"
  | "403_SUPERADMIN_AAL2_REQUIRED"
  | "403_FRESH_REAUTH_REQUIRED"
  | "403_PLATFORM_SUPERADMIN_REQUIRED"
  | "403_SUPERADMIN_ZERO_PII_SNOOPING"
  | "403_PRE_BOARDING_SANDBOX_ISOLATED"
  | "403_ROUTE_FORBIDDEN"
  | "403_OUT_OF_OU_SCOPE"
  | "403_OUT_OF_REPORTING_TREE"
  | "403_PRIVILEGE_CEILING"
  | "403_SELF_APPROVAL_BLOCKED"
  | "403_PEME_MANAGER_BLOCKED"
  | "403_CAPABILITY_REQUIRED"
  | "422_INVALID_GROUP_RANK"
  | "422_INVALID_MEMBER_ID"
  | "422_INVALID_TARGET_ID";

export class AuthzError extends Error {
  readonly httpStatus: 401 | 403 | 422;
  readonly code: AuthzErrorCode;

  constructor(
    httpStatus: 401 | 403 | 422,
    code: AuthzErrorCode,
    message: string
  ) {
    super(message);
    this.name = "AuthzError";
    this.httpStatus = httpStatus;
    this.code = code;
  }

  toResponse(): NextResponse {
    return NextResponse.json(
      {
        authenticated: this.httpStatus !== 401,
        code: this.code,
        message: this.message,
      },
      {
        status: this.httpStatus,
        headers: {
          "Cache-Control": "no-store, private",
          Pragma: "no-cache",
        },
      }
    );
  }
}

export type ResolvedAalLevel = "AAL1" | "AAL2" | "AAL3";
export type ResolvedBaseAccessLevel =
  | "ORG_OWNER"
  | "PEOPLE_ADMIN"
  | "PEOPLE_MANAGER"
  | "EMPLOYEE"
  | "PRE_BOARDING"
  | "PLATFORM_SUPERADMIN";
export type ResolvedHomeRoute = WorkspaceHomeRoute | "/superadmin" | "/setup";

export interface VerifiedSessionMeta {
  readonly id: string;
  readonly token: string;
  readonly activeOrgId: string | null;
  readonly aalLevel: ResolvedAalLevel;
  readonly isAal2: boolean;
  readonly requiresAal2: boolean;
  readonly idleTimeoutMins: number;
  readonly createdAt: Date;
  readonly lastActiveAt: Date;
  readonly expiresAt: Date;
  readonly isFresh: boolean;
}

export interface VerifiedUserMeta {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly emailVerified: boolean;
  readonly twoFactorEnabled: boolean;
  readonly isPlatformSuperadmin: boolean;
}

export interface VerifiedOrganizationSummary {
  readonly orgId: string;
  readonly orgSlug: string;
  readonly orgName: string;
  readonly orgJurisdiction: "PH" | "GLOBAL";
  readonly orgDefaultTimezone: string;
  readonly orgEmailPolicy:
    | "CORPORATE_DOMAIN_ONLY"
    | "PERSONAL_EMAIL_MFA_REQUIRED";
  readonly orgIsSandbox: boolean;
  readonly orgAiFeaturesEnabled: boolean;
  readonly orgSetupCompletedAt: Date | null;
}

export interface VerifiedEntitlementsSummary {
  readonly status:
    | "SANDBOX"
    | "TRIAL_ACTIVE"
    | "GUIDED_PILOT"
    | "SUBSCRIBED_ACTIVE"
    | "PAST_DUE_GRACE"
    | "READ_ONLY_ARCHIVE"
    | "SUSPENDED";
  readonly maxActiveEmployees: number;
  readonly maxOrgUnits: number;
  readonly maxStorageBytes: number;
  readonly maxFileBytes: number;
  readonly maxOutboundEmails: number;
  readonly canUseWebhooks: boolean;
  readonly canUseCustomGroups: boolean;
  readonly canUseCorporateDomainLock: boolean;
  readonly canUseBulkCsv: boolean;
  readonly trialExtended: boolean;
  readonly expiresAt: Date | null;
  readonly archivePurgeAt: Date | null;
}

export interface VerifiedOuScopeGrant {
  readonly mgsId: string;
  readonly scopeType:
    | "ALL"
    | "ASSIGNED_OU"
    | "DIRECT_AND_INDIRECT"
    | "DIRECT_ONLY"
    | "SELF";
  readonly ouId: string | null;
  readonly ouName: string;
  readonly ouMaterializedPath: string;
  readonly includeChildren: boolean;
}

export interface VerifiedEmployeeMeta {
  readonly empId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly empOuPath: string;
  readonly empOuName: string;
  readonly empReportsToEmpId: string | null;
  readonly empLifecycleStatus:
    | "PRE_BOARDING"
    | "READY_FOR_DAY1"
    | "ACTIVE"
    | "TERMINATED";
  readonly empIsAttendanceTracked: boolean;
}

export interface VerifiedMembershipMeta {
  readonly memId: string;
  readonly memOrgId: string;
  readonly memBaseAccessLevel:
    | "ORG_OWNER"
    | "PEOPLE_ADMIN"
    | "PEOPLE_MANAGER"
    | "EMPLOYEE"
    | "PRE_BOARDING";
  readonly memStatus: "INVITED" | "ACTIVE" | "SUSPENDED" | "TERMINATED";
  readonly memIsDpo: boolean;
  readonly memIsBreakGlass: boolean;
  readonly memIdleTimeoutMins: number;
  readonly groupCode: string;
  readonly groupName: string;
  readonly privilegeRank: number;
}

export interface VerifiedSessionContext {
  readonly kind: "PLATFORM_SUPERADMIN" | "TENANT_MEMBER" | "ONBOARDING_OWNER";
  readonly user: VerifiedUserMeta;
  readonly session: VerifiedSessionMeta;
  readonly baseAccessLevel: ResolvedBaseAccessLevel;
  readonly roleCode: string;
  readonly roleName: string;
  readonly privilegeRank: number;
  readonly isDpo: boolean;
  readonly isOwner: boolean;
  readonly isGlobalScope: boolean;
  readonly isOuScopedHr: boolean;
  readonly activeOrg: VerifiedOrganizationSummary | null;
  readonly entitlements: VerifiedEntitlementsSummary | null;
  readonly membership: VerifiedMembershipMeta | null;
  readonly employee: VerifiedEmployeeMeta | null;
  readonly ouScopes: readonly VerifiedOuScopeGrant[];
  readonly capabilities: ReadonlySet<WorkspaceCapabilityKey>;
  readonly memberContext: ActiveMemberContext | null;
  readonly authorizedRoutes: readonly string[];
  readonly homeRoute: ResolvedHomeRoute;
}

export interface SessionContextDto {
  readonly authenticated: true;
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly name: string;
    readonly twoFactorEnabled: boolean;
    readonly isPlatformSuperadmin: boolean;
  };
  readonly session: {
    readonly id: string;
    readonly aalLevel: ResolvedAalLevel;
    readonly isAal2: boolean;
    readonly requiresAal2: boolean;
    readonly isFresh: boolean;
    readonly idleTimeoutMins: number;
    readonly lastActiveAt: string;
    readonly expiresAt: string;
  };
  readonly role: {
    readonly kind: VerifiedSessionContext["kind"];
    readonly baseAccessLevel: ResolvedBaseAccessLevel;
    readonly groupCode: string;
    readonly groupName: string;
    readonly privilegeRank: number;
    readonly isDpo: boolean;
    readonly isOwner: boolean;
    readonly isGlobalScope: boolean;
    readonly isOuScopedHr: boolean;
  };
  readonly organization: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly jurisdiction: "PH" | "GLOBAL";
    readonly defaultTimezone: string;
    readonly emailPolicy:
      | "CORPORATE_DOMAIN_ONLY"
      | "PERSONAL_EMAIL_MFA_REQUIRED";
    readonly isSandbox: boolean;
  } | null;
  readonly ouScope: {
    readonly scopeType: "ALL" | "ASSIGNED" | "SELF" | "NONE";
    readonly primaryOuId: string | null;
    readonly primaryOuPath: string | null;
    readonly primaryOuName: string | null;
    readonly scopedOuPaths: readonly string[];
  };
  readonly entitlements: {
    readonly status: VerifiedEntitlementsSummary["status"];
    readonly maxActiveEmployees: number;
    readonly maxOrgUnits: number;
    readonly maxStorageBytes: number;
    readonly maxFileBytes: number;
    readonly maxOutboundEmails: number;
    readonly canUseWebhooks: boolean;
    readonly canUseCustomGroups: boolean;
    readonly canUseCorporateDomainLock: boolean;
    readonly canUseBulkCsv: boolean;
    readonly trialExtended: boolean;
    readonly expiresAt: string | null;
    readonly archivePurgeAt: string | null;
  } | null;
  readonly authorizedRoutes: readonly string[];
  readonly homeRoute: ResolvedHomeRoute;
}

function normalizeAalLevel(raw: string | null | undefined): ResolvedAalLevel {
  if (raw === "AAL3") return "AAL3";
  if (raw === "AAL2") return "AAL2";
  return "AAL1";
}

function normalizeOuPath(rawPath: string): string | null {
  const trimmed = rawPath.trim().toLowerCase();
  if (!trimmed || !trimmed.startsWith("/")) {
    return null;
  }
  if (
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    trimmed.includes("//") ||
    trimmed.includes("%2e") ||
    trimmed.includes("%2f") ||
    trimmed.includes("%5c")
  ) {
    return null;
  }
  if (trimmed === "/") {
    return "/";
  }
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function isFreshTimestamp(
  createdAt: Date,
  nowMs: number,
  maxAgeSeconds: number = SESSION_FRESH_AGE_SECONDS
): boolean {
  return nowMs - createdAt.getTime() <= maxAgeSeconds * 1000;
}

/**
 * Discovers the active organization UUID for a verified user when
 * `sessions.ses_active_org_id` has not yet been bound. Executes strictly
 * filtered by the authenticated `userId` under `loombrace_app` with scoped
 * lookup bypass, returning only organization IDs (never employee PII).
 */
async function discoverMembershipOrgForUser(userId: string): Promise<{
  readonly activeOrgId: string | null;
  readonly hasInactiveMembershipOnly: boolean;
}> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE loombrace_app`);
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);
    await tx.execute(
      sql`SELECT set_config('app.actor_usr_id', ${userId}, true)`
    );

    const rows = await tx
      .select({
        memOrgId: organizationMemberships.memOrgId,
        memStatus: organizationMemberships.memStatus,
      })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.memUsrId, userId))
      .orderBy(asc(organizationMemberships.memCreatedAt))
      .limit(10);

    const activeRow = rows.find((row) => row.memStatus === "ACTIVE");
    if (activeRow) {
      return {
        activeOrgId: activeRow.memOrgId,
        hasInactiveMembershipOnly: false,
      };
    }

    return {
      activeOrgId: null,
      hasInactiveMembershipOnly: rows.length > 0,
    };
  });
}

/**
 * Computes direct and indirect subordinate employee IDs via a PostgreSQL
 * recursive CTE on `employees.emp_reports_to_emp_id` with cycle protection.
 */
async function queryReportingTreeIds(
  tx: LoombraceTx,
  orgId: string,
  managerEmpId: string
): Promise<{
  readonly directReportEmpIds: readonly string[];
  readonly indirectReportEmpIds: readonly string[];
  readonly allReportEmpIds: readonly string[];
}> {
  const result = await tx.execute(sql`
    WITH RECURSIVE reporting_tree AS (
      SELECT
        e.emp_id,
        1 AS depth,
        ARRAY[e.emp_id] AS visited
      FROM public.employees e
      WHERE e.emp_org_id = ${orgId}::uuid
        AND e.emp_reports_to_emp_id = ${managerEmpId}::uuid
        AND e.emp_lifecycle_status = 'ACTIVE'
      UNION ALL
      SELECT
        child.emp_id,
        rt.depth + 1 AS depth,
        rt.visited || child.emp_id
      FROM public.employees child
      INNER JOIN reporting_tree rt
        ON child.emp_reports_to_emp_id = rt.emp_id
      WHERE child.emp_org_id = ${orgId}::uuid
        AND child.emp_lifecycle_status = 'ACTIVE'
        AND rt.depth < 16
        AND NOT (child.emp_id = ANY(rt.visited))
    )
    SELECT emp_id, MIN(depth)::int AS depth
    FROM reporting_tree
    GROUP BY emp_id
  `);

  const directReportEmpIds: string[] = [];
  const indirectReportEmpIds: string[] = [];

  for (const rawRow of result as unknown as Array<{
    emp_id?: unknown;
    depth?: unknown;
  }>) {
    const empId = typeof rawRow.emp_id === "string" ? rawRow.emp_id : null;
    const depth = Number(rawRow.depth ?? 0);
    if (!empId) continue;
    if (depth === 1) {
      directReportEmpIds.push(empId);
    } else if (depth > 1) {
      indirectReportEmpIds.push(empId);
    }
  }

  return {
    directReportEmpIds,
    indirectReportEmpIds,
    allReportEmpIds: [...directReportEmpIds, ...indirectReportEmpIds],
  };
}

/**
 * Resolves the authoritative, server-verified session and decoupled AuthZ
 * context for an incoming request.
 *
 * Security invariants:
 * - Enforces inactivity idle timeouts (`ses_last_active_at` vs
 *   `mem_idle_timeout_mins`, capped at `<= 60` mins for `ORG_OWNER`,
 *   `PEOPLE_ADMIN`, and `PLATFORM_SUPERADMIN`), revoking expired sessions.
 * - Isolates `PLATFORM_SUPERADMIN` strictly to the zero-PII control plane
 *   (never queries tenant membership or employee records).
 * - Loads all tenant membership, permission group, OU scope, employee, and
 *   entitlement records inside `withTenantContext(orgId, ...)` under native
 *   PostgreSQL `FORCE ROW LEVEL SECURITY` (`loombrace_app`).
 * - Never inspects `emp_job_title` or hardcoded plan names.
 */
export async function getVerifiedSessionContext(
  requestHeaders?: Headers
): Promise<VerifiedSessionContext> {
  const resolvedHeaders = requestHeaders ?? (await nextHeaders());
  const sessionResponse = await auth.api.getSession({
    headers: resolvedHeaders,
  });

  if (!sessionResponse?.session || !sessionResponse.user) {
    throw new AuthzError(
      401,
      "401_UNAUTHENTICATED",
      "Authentication required. Sign in to access Loombrace."
    );
  }

  const nowMs = Date.now();
  const now = new Date(nowMs);

  const [sessionRow] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.token, sessionResponse.session.token))
    .limit(1);

  if (!sessionRow) {
    throw new AuthzError(
      401,
      "401_UNAUTHENTICATED",
      "Your session is no longer active. Please sign in again."
    );
  }

  if (sessionRow.expiresAt.getTime() <= nowMs) {
    await db.delete(sessions).where(eq(sessions.id, sessionRow.id));
    throw new AuthzError(
      401,
      "401_SESSION_EXPIRED",
      "Your 24-hour maximum session duration has expired. Please sign in again."
    );
  }

  const [userRow] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      emailVerified: users.emailVerified,
      twoFactorEnabled: users.twoFactorEnabled,
      usrIsPlatformSuperadmin: users.usrIsPlatformSuperadmin,
    })
    .from(users)
    .where(eq(users.id, sessionRow.userId))
    .limit(1);

  if (!userRow) {
    await db.delete(sessions).where(eq(sessions.id, sessionRow.id));
    throw new AuthzError(
      401,
      "401_UNAUTHENTICATED",
      "User identity could not be verified. Please sign in again."
    );
  }

  const aalLevel = normalizeAalLevel(sessionRow.sesAalLevel);
  const isAal2 = aalLevel === "AAL2" || aalLevel === "AAL3";
  const isFresh = isFreshTimestamp(sessionRow.createdAt, nowMs);

  const userMeta: VerifiedUserMeta = {
    id: userRow.id,
    email: userRow.email,
    name: userRow.name,
    emailVerified: userRow.emailVerified,
    twoFactorEnabled: userRow.twoFactorEnabled,
    isPlatformSuperadmin: userRow.usrIsPlatformSuperadmin,
  };

  // =========================================================================
  // 1. PLATFORM_SUPERADMIN — Strictly Isolated Zero-PII Control Plane
  // =========================================================================
  if (userRow.usrIsPlatformSuperadmin) {
    const idleLimitMs = PRIVILEGED_MAX_IDLE_MINS * 60_000;
    if (nowMs - sessionRow.sesLastActiveAt.getTime() > idleLimitMs) {
      await db.delete(sessions).where(eq(sessions.id, sessionRow.id));
      throw new AuthzError(
        401,
        "401_SESSION_IDLE_EXPIRED",
        "Platform Superadmin session expired after 60 minutes of inactivity. Sign in again with AAL2 MFA."
      );
    }

    await db
      .update(sessions)
      .set({ sesLastActiveAt: now, updatedAt: now })
      .where(eq(sessions.id, sessionRow.id));

    return {
      kind: "PLATFORM_SUPERADMIN",
      user: userMeta,
      session: {
        id: sessionRow.id,
        token: sessionRow.token,
        activeOrgId: null,
        aalLevel,
        isAal2,
        requiresAal2: true,
        idleTimeoutMins: PRIVILEGED_MAX_IDLE_MINS,
        createdAt: sessionRow.createdAt,
        lastActiveAt: now,
        expiresAt: sessionRow.expiresAt,
        isFresh,
      },
      baseAccessLevel: "PLATFORM_SUPERADMIN",
      roleCode: "PLATFORM_SUPERADMIN",
      roleName: "Platform Superadmin",
      privilegeRank: 100,
      isDpo: false,
      isOwner: false,
      isGlobalScope: false,
      isOuScopedHr: false,
      activeOrg: null,
      entitlements: null,
      membership: null,
      employee: null,
      ouScopes: [],
      capabilities: new Set<WorkspaceCapabilityKey>(),
      memberContext: null,
      authorizedRoutes: ["/superadmin"],
      homeRoute: "/superadmin",
    };
  }

  // =========================================================================
  // 2. Resolve Tenant `orgId` (Active Session Binding or First Active Org)
  // =========================================================================
  let resolvedOrgId = sessionRow.sesActiveOrgId;
  if (!resolvedOrgId) {
    const discovered = await discoverMembershipOrgForUser(userRow.id);
    if (discovered.activeOrgId) {
      resolvedOrgId = discovered.activeOrgId;
    } else if (discovered.hasInactiveMembershipOnly) {
      await db.delete(sessions).where(eq(sessions.id, sessionRow.id));
      throw new AuthzError(
        401,
        "401_MEMBERSHIP_INACTIVE",
        "Your organization membership is no longer active. Contact your Organization Owner or HR administrator."
      );
    } else {
      // Brand-new self-serve owner who completed /signup prior to /setup
      const idleLimitMs = PRIVILEGED_MAX_IDLE_MINS * 60_000;
      if (nowMs - sessionRow.sesLastActiveAt.getTime() > idleLimitMs) {
        await db.delete(sessions).where(eq(sessions.id, sessionRow.id));
        throw new AuthzError(
          401,
          "401_SESSION_IDLE_EXPIRED",
          "Your onboarding session expired due to inactivity. Please sign in again."
        );
      }

      await db
        .update(sessions)
        .set({ sesLastActiveAt: now, updatedAt: now })
        .where(eq(sessions.id, sessionRow.id));

      return {
        kind: "ONBOARDING_OWNER",
        user: userMeta,
        session: {
          id: sessionRow.id,
          token: sessionRow.token,
          activeOrgId: null,
          aalLevel,
          isAal2,
          requiresAal2: true,
          idleTimeoutMins: PRIVILEGED_MAX_IDLE_MINS,
          createdAt: sessionRow.createdAt,
          lastActiveAt: now,
          expiresAt: sessionRow.expiresAt,
          isFresh,
        },
        baseAccessLevel: "ORG_OWNER",
        roleCode: "ORG_OWNER",
        roleName: "Organization Owner",
        privilegeRank: 100,
        isDpo: false,
        isOwner: true,
        isGlobalScope: true,
        isOuScopedHr: false,
        activeOrg: null,
        entitlements: null,
        membership: null,
        employee: null,
        ouScopes: [],
        capabilities: new Set<WorkspaceCapabilityKey>(),
        memberContext: null,
        authorizedRoutes: ["/setup"],
        homeRoute: "/setup",
      };
    }
  }

  // =========================================================================
  // 3. Load Tenant Authorization Context Strictly Inside Native RLS
  // =========================================================================
  const tenantPayload = await withTenantContext(resolvedOrgId, async (tx) => {
    const [orgRow] = await tx
      .select({
        orgId: organizations.orgId,
        orgSlug: organizations.orgSlug,
        orgName: organizations.orgName,
        orgJurisdiction: organizations.orgJurisdiction,
        orgDefaultTimezone: organizations.orgDefaultTimezone,
        orgEmailPolicy: organizations.orgEmailPolicy,
        orgIsSandbox: organizations.orgIsSandbox,
        orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled,
        orgSetupCompletedAt: organizations.orgSetupCompletedAt,
      })
      .from(organizations)
      .where(eq(organizations.orgId, resolvedOrgId))
      .limit(1);

    if (!orgRow) {
      return null;
    }

    const [membershipRow] = await tx
      .select({
        memId: organizationMemberships.memId,
        memOrgId: organizationMemberships.memOrgId,
        memBaseAccessLevel: organizationMemberships.memBaseAccessLevel,
        memStatus: organizationMemberships.memStatus,
        memPrimaryGrpId: organizationMemberships.memPrimaryGrpId,
        memIsDpo: organizationMemberships.memIsDpo,
        memIsBreakGlass: organizationMemberships.memIsBreakGlass,
        memIdleTimeoutMins: organizationMemberships.memIdleTimeoutMins,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.memOrgId, resolvedOrgId),
          eq(organizationMemberships.memUsrId, userRow.id)
        )
      )
      .limit(1);

    if (!membershipRow || membershipRow.memStatus !== "ACTIVE") {
      return { inactive: true as const };
    }

    const [entitlementRow] = await tx
      .select({
        entStatus: organizationEntitlements.entStatus,
        entMaxActiveEmployees: organizationEntitlements.entMaxActiveEmployees,
        entMaxOrgUnits: organizationEntitlements.entMaxOrgUnits,
        entMaxStorageBytes: organizationEntitlements.entMaxStorageBytes,
        entMaxFileBytes: organizationEntitlements.entMaxFileBytes,
        entMaxOutboundEmails: organizationEntitlements.entMaxOutboundEmails,
        entCanUseWebhooks: organizationEntitlements.entCanUseWebhooks,
        entCanUseCustomGroups: organizationEntitlements.entCanUseCustomGroups,
        entCanUseCorporateDomainLock:
          organizationEntitlements.entCanUseCorporateDomainLock,
        entCanUseBulkCsv: organizationEntitlements.entCanUseBulkCsv,
        entTrialExtended: organizationEntitlements.entTrialExtended,
        entExpiresAt: organizationEntitlements.entExpiresAt,
        entArchivePurgeAt: organizationEntitlements.entArchivePurgeAt,
      })
      .from(organizationEntitlements)
      .where(eq(organizationEntitlements.entOrgId, resolvedOrgId))
      .limit(1);

    const scopeRows = await tx
      .select({
        mgsId: membershipGroupScopes.mgsId,
        mgsGrpId: membershipGroupScopes.mgsGrpId,
        mgsScopeType: membershipGroupScopes.mgsScopeType,
        mgsOuId: membershipGroupScopes.mgsOuId,
        mgsIncludeChildren: membershipGroupScopes.mgsIncludeChildren,
      })
      .from(membershipGroupScopes)
      .where(eq(membershipGroupScopes.mgsMemId, membershipRow.memId));

    const referencedGroupIds = Array.from(
      new Set<string>(
        [
          membershipRow.memPrimaryGrpId,
          ...scopeRows.map((row) => row.mgsGrpId),
        ].filter((id): id is string => Boolean(id))
      )
    );

    const groupRows =
      referencedGroupIds.length > 0
        ? await tx
            .select({
              grpId: permissionGroups.grpId,
              grpCode: permissionGroups.grpCode,
              grpName: permissionGroups.grpName,
              grpPrivilegeRank: permissionGroups.grpPrivilegeRank,
              grpCapabilitiesJson: permissionGroups.grpCapabilitiesJson,
            })
            .from(permissionGroups)
            .where(inArray(permissionGroups.grpId, referencedGroupIds))
        : [];

    const unitRows = await tx
      .select({
        ouId: orgUnits.ouId,
        ouName: orgUnits.ouName,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
        ouIsRoot: orgUnits.ouIsRoot,
      })
      .from(orgUnits)
      .where(isNull(orgUnits.ouArchivedAt));

    // Strictly omit `empJobTitle` from all AuthZ projections
    const [employeeRow] = await tx
      .select({
        empId: employees.empId,
        empCode: employees.empCode,
        empLegalFullName: employees.empLegalFullName,
        empOuId: employees.empOuId,
        empReportsToEmpId: employees.empReportsToEmpId,
        empLifecycleStatus: employees.empLifecycleStatus,
        empIsAttendanceTracked: employees.empIsAttendanceTracked,
      })
      .from(employees)
      .where(eq(employees.empMemId, membershipRow.memId))
      .limit(1);

    const reportingTree =
      employeeRow && membershipRow.memBaseAccessLevel !== "PRE_BOARDING"
        ? await queryReportingTreeIds(tx, resolvedOrgId, employeeRow.empId)
        : {
            directReportEmpIds: [],
            indirectReportEmpIds: [],
            allReportEmpIds: [],
          };

    return {
      inactive: false as const,
      orgRow,
      membershipRow,
      entitlementRow: entitlementRow ?? null,
      scopeRows,
      groupRows,
      unitRows,
      employeeRow: employeeRow ?? null,
      reportingTree,
    };
  });

  if (!tenantPayload || tenantPayload.inactive) {
    await db.delete(sessions).where(eq(sessions.id, sessionRow.id));
    throw new AuthzError(
      401,
      "401_MEMBERSHIP_INACTIVE",
      "Your active organization membership could not be verified. Sign in again or contact your administrator."
    );
  }

  const {
    orgRow,
    membershipRow,
    entitlementRow,
    scopeRows,
    groupRows,
    unitRows,
    employeeRow,
    reportingTree,
  } = tenantPayload;

  // Enforce inactivity idle timeout (hard-capped at 60m for ORG_OWNER / PEOPLE_ADMIN)
  const isPrivilegedRole =
    membershipRow.memBaseAccessLevel === "ORG_OWNER" ||
    membershipRow.memBaseAccessLevel === "PEOPLE_ADMIN";
  const effectiveIdleMins = isPrivilegedRole
    ? Math.min(
        membershipRow.memIdleTimeoutMins || PRIVILEGED_MAX_IDLE_MINS,
        PRIVILEGED_MAX_IDLE_MINS
      )
    : membershipRow.memIdleTimeoutMins || DEFAULT_IDLE_MINS;

  if (nowMs - sessionRow.sesLastActiveAt.getTime() > effectiveIdleMins * 60_000) {
    await db.delete(sessions).where(eq(sessions.id, sessionRow.id));
    throw new AuthzError(
      401,
      "401_SESSION_IDLE_EXPIRED",
      `Session expired after ${effectiveIdleMins} minutes of inactivity. Please sign in again.`
    );
  }

  // Update `ses_last_active_at` and persist `ses_active_org_id` binding
  await db
    .update(sessions)
    .set({
      sesActiveOrgId: resolvedOrgId,
      sesLastActiveAt: now,
      updatedAt: now,
    })
    .where(eq(sessions.id, sessionRow.id));

  const groupById = new Map(groupRows.map((g) => [g.grpId, g]));
  const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
  const rootUnit = unitRows.find((u) => u.ouIsRoot) ?? unitRows[0] ?? null;
  const primaryGroup = membershipRow.memPrimaryGrpId
    ? groupById.get(membershipRow.memPrimaryGrpId)
    : undefined;

  const isPreBoarding = membershipRow.memBaseAccessLevel === "PRE_BOARDING";
  const capabilities = new Set<WorkspaceCapabilityKey>();

  if (!isPreBoarding) {
    for (const cap of primaryGroup?.grpCapabilitiesJson ?? []) {
      capabilities.add(cap as WorkspaceCapabilityKey);
    }
    for (const scope of scopeRows) {
      const scopeGroup = groupById.get(scope.mgsGrpId);
      for (const cap of scopeGroup?.grpCapabilitiesJson ?? []) {
        capabilities.add(cap as WorkspaceCapabilityKey);
      }
    }
  }

  const ouScopes: VerifiedOuScopeGrant[] = [];
  const authorizedScopes: AuthorizedOuScope[] = [];
  const scopedOuPathSet = new Set<string>();
  let hasAllScopeGrant = false;

  for (const scope of scopeRows) {
    const unit = scope.mgsOuId ? unitById.get(scope.mgsOuId) : undefined;
    if (scope.mgsScopeType === "ALL") {
      hasAllScopeGrant = true;
      scopedOuPathSet.add("/");
      ouScopes.push({
        mgsId: scope.mgsId,
        scopeType: "ALL",
        ouId: unit?.ouId ?? rootUnit?.ouId ?? null,
        ouName: unit?.ouName ?? "All Organization Units",
        ouMaterializedPath: "/",
        includeChildren: true,
      });
      authorizedScopes.push({
        mgs_id: scope.mgsId,
        mgs_scope_type: "ALL",
        ou_id: unit?.ouId ?? rootUnit?.ouId ?? "",
        ou_name: unit?.ouName ?? "All Organization Units",
        ou_materialized_path: "/",
        mgs_include_children: true,
      });
    } else if (scope.mgsScopeType === "ASSIGNED_OU" && unit) {
      const normalizedPath = normalizeOuPath(unit.ouMaterializedPath) ?? "/";
      scopedOuPathSet.add(normalizedPath);
      ouScopes.push({
        mgsId: scope.mgsId,
        scopeType: "ASSIGNED_OU",
        ouId: unit.ouId,
        ouName: unit.ouName,
        ouMaterializedPath: normalizedPath,
        includeChildren: scope.mgsIncludeChildren,
      });
      authorizedScopes.push({
        mgs_id: scope.mgsId,
        mgs_scope_type: "ASSIGNED",
        ou_id: unit.ouId,
        ou_name: unit.ouName,
        ou_materialized_path: normalizedPath,
        mgs_include_children: scope.mgsIncludeChildren,
      });
    } else if (unit) {
      const normalizedPath = normalizeOuPath(unit.ouMaterializedPath) ?? "/";
      ouScopes.push({
        mgsId: scope.mgsId,
        scopeType: scope.mgsScopeType,
        ouId: unit.ouId,
        ouName: unit.ouName,
        ouMaterializedPath: normalizedPath,
        includeChildren: scope.mgsIncludeChildren,
      });
    }
  }

  const employeeUnit = employeeRow ? unitById.get(employeeRow.empOuId) : undefined;
  const resolvedGroupCode = isPreBoarding
    ? "PRE_BOARDING"
    : primaryGroup?.grpCode ?? membershipRow.memBaseAccessLevel;
  const resolvedGroupName = isPreBoarding
    ? "Pre-Boarding Candidate"
    : primaryGroup?.grpName ?? membershipRow.memBaseAccessLevel;
  const resolvedPrivilegeRank = isPreBoarding
    ? 10
    : primaryGroup?.grpPrivilegeRank ?? 0;

  const isOwner =
    !isPreBoarding &&
    (membershipRow.memBaseAccessLevel === "ORG_OWNER" ||
      capabilities.has("governance.owners.manage"));
  const isVaultAuthorized =
    !isPreBoarding && capabilities.has("vault.documents.verify");
  const isGlobalScope =
    !isPreBoarding &&
    (isOwner ||
      hasAllScopeGrant ||
      (isVaultAuthorized && capabilities.has("dashboard.overview.view")));
  const isOuScopedHr = !isPreBoarding && isVaultAuthorized && !isGlobalScope;

  if (isGlobalScope) {
    scopedOuPathSet.add("/");
  } else if (scopedOuPathSet.size === 0 && employeeUnit) {
    scopedOuPathSet.add(
      normalizeOuPath(employeeUnit.ouMaterializedPath) ?? employeeUnit.ouMaterializedPath
    );
  }

  const primaryAssignedScope = authorizedScopes[0];
  const primaryOuId = isGlobalScope
    ? rootUnit?.ouId ?? ""
    : primaryAssignedScope?.ou_id ?? employeeUnit?.ouId ?? rootUnit?.ouId ?? "";
  const primaryOuPath = isGlobalScope
    ? "/"
    : primaryAssignedScope?.ou_materialized_path ??
      employeeUnit?.ouMaterializedPath ??
      rootUnit?.ouMaterializedPath ??
      "/hq/";
  const primaryOuName = isGlobalScope
    ? "All Organization Units"
    : primaryAssignedScope?.ou_name ??
      employeeUnit?.ouName ??
      rootUnit?.ouName ??
      "Headquarters";

  const teamScopeMode: TeamScopeMode = isPreBoarding
    ? "NONE"
    : isGlobalScope
      ? "GLOBAL_PREVIEW"
      : isOuScopedHr
        ? "ASSIGNED_OU_PREVIEW"
        : capabilities.has("team.floor.view")
          ? "REPORTING_TREE"
          : "NONE";

  const homeRoute: WorkspaceHomeRoute = isPreBoarding
    ? "/preboarding"
    : isOwner
      ? "/dashboard"
      : isVaultAuthorized
        ? "/vault"
        : capabilities.has("team.floor.view")
          ? "/team"
          : "/me";

  const memberContext: ActiveMemberContext = {
    mem_id: membershipRow.memId,
    emp_id: employeeRow?.empId ?? "",
    emp_code: employeeRow?.empCode ?? "",
    emp_legal_full_name: employeeRow?.empLegalFullName ?? userRow.name,
    grp_code: resolvedGroupCode,
    grp_name: resolvedGroupName,
    grp_privilege_rank: resolvedPrivilegeRank,
    mem_aal2_verified: isAal2,
    mem_is_dpo: membershipRow.memIsDpo,
    mgs_scope_type: isPreBoarding
      ? "SELF"
      : isGlobalScope
        ? "ALL"
        : authorizedScopes.length > 0
          ? "ASSIGNED"
          : "SELF",
    authorizedScopes,
    capabilities,
    scopedOuPaths: Array.from(scopedOuPathSet),
    primaryOuId,
    primaryOuPath,
    primaryOuName,
    reportsToEmpId: employeeRow?.empReportsToEmpId ?? null,
    isAttendanceTracked: employeeRow?.empIsAttendanceTracked ?? false,
    isOwner,
    isGlobalScope,
    isGlobalPreview: isGlobalScope,
    isOuScopedHr,
    teamScopeMode,
    homeRoute,
    directReportEmpIds: reportingTree.directReportEmpIds,
    indirectReportEmpIds: reportingTree.indirectReportEmpIds,
    reportingTreeEmpIds: reportingTree.allReportEmpIds,
  };

  const authorizedRoutes = isPreBoarding
    ? ["/preboarding"]
    : getAuthorizedSidebarNav(memberContext).map((item) => item.href);

  const requiresAal2 =
    isPrivilegedRole ||
    (orgRow.orgEmailPolicy === "PERSONAL_EMAIL_MFA_REQUIRED" &&
      !isPreBoarding &&
      (employeeRow?.empLifecycleStatus === "ACTIVE" || !employeeRow));

  return {
    kind: "TENANT_MEMBER",
    user: userMeta,
    session: {
      id: sessionRow.id,
      token: sessionRow.token,
      activeOrgId: resolvedOrgId,
      aalLevel,
      isAal2,
      requiresAal2,
      idleTimeoutMins: effectiveIdleMins,
      createdAt: sessionRow.createdAt,
      lastActiveAt: now,
      expiresAt: sessionRow.expiresAt,
      isFresh,
    },
    baseAccessLevel: membershipRow.memBaseAccessLevel,
    roleCode: resolvedGroupCode,
    roleName: resolvedGroupName,
    privilegeRank: resolvedPrivilegeRank,
    isDpo: membershipRow.memIsDpo,
    isOwner,
    isGlobalScope,
    isOuScopedHr,
    activeOrg: {
      orgId: orgRow.orgId,
      orgSlug: orgRow.orgSlug,
      orgName: orgRow.orgName,
      orgJurisdiction: orgRow.orgJurisdiction,
      orgDefaultTimezone: orgRow.orgDefaultTimezone,
      orgEmailPolicy: orgRow.orgEmailPolicy,
      orgIsSandbox: orgRow.orgIsSandbox,
      orgAiFeaturesEnabled: orgRow.orgAiFeaturesEnabled,
      orgSetupCompletedAt: orgRow.orgSetupCompletedAt,
    },
    entitlements: entitlementRow
      ? {
          status: entitlementRow.entStatus,
          maxActiveEmployees: entitlementRow.entMaxActiveEmployees,
          maxOrgUnits: entitlementRow.entMaxOrgUnits,
          maxStorageBytes: entitlementRow.entMaxStorageBytes,
          maxFileBytes: entitlementRow.entMaxFileBytes,
          maxOutboundEmails: entitlementRow.entMaxOutboundEmails,
          canUseWebhooks: entitlementRow.entCanUseWebhooks,
          canUseCustomGroups: entitlementRow.entCanUseCustomGroups,
          canUseCorporateDomainLock:
            entitlementRow.entCanUseCorporateDomainLock,
          canUseBulkCsv: entitlementRow.entCanUseBulkCsv,
          trialExtended: entitlementRow.entTrialExtended,
          expiresAt: entitlementRow.entExpiresAt,
          archivePurgeAt: entitlementRow.entArchivePurgeAt,
        }
      : null,
    membership: {
      memId: membershipRow.memId,
      memOrgId: membershipRow.memOrgId,
      memBaseAccessLevel: membershipRow.memBaseAccessLevel,
      memStatus: membershipRow.memStatus,
      memIsDpo: membershipRow.memIsDpo,
      memIsBreakGlass: membershipRow.memIsBreakGlass,
      memIdleTimeoutMins: effectiveIdleMins,
      groupCode: resolvedGroupCode,
      groupName: resolvedGroupName,
      privilegeRank: resolvedPrivilegeRank,
    },
    employee: employeeRow
      ? {
          empId: employeeRow.empId,
          empCode: employeeRow.empCode,
          empLegalFullName: employeeRow.empLegalFullName,
          empOuId: employeeRow.empOuId,
          empOuPath: employeeUnit?.ouMaterializedPath ?? "/hq/",
          empOuName: employeeUnit?.ouName ?? "Headquarters",
          empReportsToEmpId: employeeRow.empReportsToEmpId,
          empLifecycleStatus: employeeRow.empLifecycleStatus,
          empIsAttendanceTracked: employeeRow.empIsAttendanceTracked,
        }
      : null,
    ouScopes,
    capabilities,
    memberContext,
    authorizedRoutes,
    homeRoute,
  };
}

/**
 * Enforces NIST SP 800-63B-4 AAL2 MFA on `ORG_OWNER`, `PEOPLE_ADMIN` (Global
 * or Scoped), `PLATFORM_SUPERADMIN`, SME personal-email `ACTIVE` users, or any
 * sensitive operation passing `{ forceForAll: true }`.
 */
export function requireAal2(
  ctx: VerifiedSessionContext,
  options?: { readonly forceForAll?: boolean }
): void {
  const mustHaveAal2 = options?.forceForAll === true || ctx.session.requiresAal2;
  if (!mustHaveAal2) {
    return;
  }
  if (!ctx.session.isAal2) {
    throw new AuthzError(
      403,
      "403_AAL2_MFA_REQUIRED",
      `403 Forbidden (403_AAL2_MFA_REQUIRED): NIST SP 800-63B-4 AAL2 MFA verification is required for ${ctx.roleCode}. Complete two-factor verification at /mfa-verify.`
    );
  }
}

/**
 * Enforces Platform Superadmin identity AND NIST SP 800-63B-4 AAL2 MFA on
 * every `/api/superadmin/*` Route Handler:
 * - Rejects all 6 tenant roles and sandbox sessions with `403_PLATFORM_SUPERADMIN_REQUIRED`.
 * - Delegates MFA verification to `requireAal2(ctx, { forceForAll: true })` and
 *   surfaces `403_SUPERADMIN_AAL2_REQUIRED` when AAL2 is missing.
 */
export function requirePlatformSuperadminAal2(
  ctx: VerifiedSessionContext
): void {
  if (
    ctx.kind !== "PLATFORM_SUPERADMIN" ||
    !ctx.user.isPlatformSuperadmin ||
    ctx.activeOrg?.orgIsSandbox === true
  ) {
    throw new AuthzError(
      403,
      "403_PLATFORM_SUPERADMIN_REQUIRED",
      `403 Forbidden (403_PLATFORM_SUPERADMIN_REQUIRED): Role ${ctx.roleCode} is not authorized to access the isolated Platform Superadmin Control Plane.`
    );
  }

  try {
    requireAal2(ctx, { forceForAll: true });
  } catch (err) {
    if (err instanceof AuthzError && err.code === "403_AAL2_MFA_REQUIRED") {
      throw new AuthzError(
        403,
        "403_SUPERADMIN_AAL2_REQUIRED",
        "403 Forbidden (403_SUPERADMIN_AAL2_REQUIRED): NIST SP 800-63B-4 AAL2 MFA verification is mandatory before operating the Platform Superadmin Control Plane."
      );
    }
    throw err;
  }
}

/**
 * Enforces OWASP ASVS V7.5.1 fresh authentication (`<= 5 minutes` default)
 * before high-risk mutations (owner transfers, security group elevation,
 * offboarding kill switch, or certified disposal).
 */
export function requireFreshReauth(
  ctx: VerifiedSessionContext,
  maxAgeSeconds: number = SESSION_FRESH_AGE_SECONDS
): void {
  if (!isFreshTimestamp(ctx.session.createdAt, Date.now(), maxAgeSeconds)) {
    throw new AuthzError(
      403,
      "403_FRESH_REAUTH_REQUIRED",
      `403 Forbidden (403_FRESH_REAUTH_REQUIRED): Re-authenticate within the last ${Math.floor(maxAgeSeconds / 60)} minutes before executing this high-risk security action.`
    );
  }
}

/**
 * Enforces the locked 7-role route matrix server-side:
 * - `PLATFORM_SUPERADMIN`: strictly `/superadmin` (and `/api/superadmin/*`) with AAL2;
 *   all tenant workspace routes blocked with `403_SUPERADMIN_ZERO_PII_SNOOPING`.
 * - `PRE_BOARDING`: strict `E-01` whitelist (`/preboarding`, `/api/preboarding/me/*`,
 *   `/api/esign/me/*`) via `evaluatePreBoardingEndpointAccess()`.
 * - Tenant roles (`ORG_OWNER`, Global `PEOPLE_ADMIN`, Scoped `PEOPLE_ADMIN`,
 *   `PEOPLE_MANAGER`, `EMPLOYEE`): evaluated verbatim via `evaluateRouteAccess()`.
 */
export function assertRouteAccess(
  ctx: VerifiedSessionContext,
  pathname: string
): void {
  const cleanPath = (pathname.split(/[?#]/, 1)[0] ?? "")
    .trim()
    .replace(/\\/g, "/")
    .toLowerCase();

  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    const isSuperadminTarget =
      cleanPath === "/superadmin" ||
      cleanPath.startsWith("/superadmin/") ||
      cleanPath.startsWith("/api/superadmin/");

    if (!isSuperadminTarget) {
      throw new AuthzError(
        403,
        "403_SUPERADMIN_ZERO_PII_SNOOPING",
        `403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin accounts are isolated to /superadmin and cannot access tenant workspace route "${pathname}".`
      );
    }

    const decision = evaluateSuperadminAccess({
      actorRole: "PLATFORM_SUPERADMIN",
      aal2Verified: ctx.session.isAal2,
      isSandboxSession: false,
      actorEmail: ctx.user.email,
    });
    if (!decision.allowed) {
      throw new AuthzError(403, decision.code, decision.message);
    }
    return;
  }

  if (ctx.kind === "ONBOARDING_OWNER") {
    const isSetupTarget =
      cleanPath === "/setup" ||
      cleanPath.startsWith("/setup/") ||
      cleanPath === "/mfa-verify";
    if (!isSetupTarget) {
      throw new AuthzError(
        403,
        "403_ROUTE_FORBIDDEN",
        "Complete organization setup at /setup before accessing workspace routes."
      );
    }
    return;
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    const decision = evaluatePreBoardingEndpointAccess(pathname);
    if (!decision.allowed) {
      throw new AuthzError(403, decision.code, decision.message);
    }
    return;
  }

  if (!ctx.memberContext) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Unable to evaluate workspace route permissions for this membership."
    );
  }

  const decision = evaluateRouteAccess(ctx.memberContext, pathname);
  if (!decision.allowed) {
    throw new AuthzError(403, decision.code, decision.message);
  }
}

/**
 * Enforces AD-style `org_units.ou_materialized_path` boundary checks for
 * OU-scoped roles (e.g., Scoped HRBP on `/hq/operations/`).
 */
export function assertOuScope(
  ctx: VerifiedSessionContext,
  targetOuPath: string
): void {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant organization unit records."
    );
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts cannot query organization unit scopes."
    );
  }

  const normalizedTarget = normalizeOuPath(targetOuPath);
  if (!normalizedTarget) {
    throw new AuthzError(
      403,
      "403_OUT_OF_OU_SCOPE",
      "403 Forbidden (403_OUT_OF_OU_SCOPE): Invalid or malformed target organization unit path."
    );
  }

  if (ctx.isGlobalScope) {
    return;
  }

  const matched = ctx.ouScopes.some((scope) => {
    if (scope.scopeType === "ALL" || scope.ouMaterializedPath === "/") {
      return true;
    }
    if (scope.scopeType !== "ASSIGNED_OU") {
      return false;
    }
    const normalizedScope = normalizeOuPath(scope.ouMaterializedPath);
    if (!normalizedScope) return false;
    if (normalizedTarget === normalizedScope) {
      return true;
    }
    if (scope.includeChildren) {
      return normalizedTarget.startsWith(normalizedScope);
    }
    return false;
  });

  if (!matched) {
    throw new AuthzError(
      403,
      "403_OUT_OF_OU_SCOPE",
      `403 Forbidden (403_OUT_OF_OU_SCOPE): Target organization unit resides outside your authorized scope (${ctx.memberContext?.primaryOuPath ?? "restricted"}). Zero out-of-scope metadata disclosed.`
    );
  }
}

/**
 * Enforces recursive reporting-tree scope via PostgreSQL recursive CTE on
 * `employees.emp_reports_to_emp_id`. Never widens `PEOPLE_MANAGER` access to
 * same-OU non-subordinates.
 */
export async function assertReportingTreeScope(
  ctx: VerifiedSessionContext,
  targetEmpId: string,
  options?: { readonly includeSelf?: boolean; readonly tx?: LoombraceTx }
): Promise<void> {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant employee reporting trees."
    );
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts have zero reporting-tree access."
    );
  }

  const trimmedTarget = targetEmpId.trim();
  if (!UUID_PATTERN.test(trimmedTarget)) {
    throw new AuthzError(
      422,
      "422_INVALID_TARGET_ID",
      "Target employee identifier must be a valid UUID."
    );
  }

  if (!ctx.activeOrg || !ctx.employee) {
    throw new AuthzError(
      403,
      "403_OUT_OF_REPORTING_TREE",
      "403 Forbidden (403_OUT_OF_REPORTING_TREE): Active employee reporting context is required."
    );
  }

  if (options?.includeSelf && trimmedTarget === ctx.employee.empId) {
    return;
  }

  const orgId = ctx.activeOrg.orgId;
  const actorEmpId = ctx.employee.empId;

  const runAncestorCheck = async (tx: LoombraceTx): Promise<boolean> => {
    const rows = await tx.execute(sql`
      WITH RECURSIVE ancestor_chain AS (
        SELECT
          e.emp_id,
          e.emp_reports_to_emp_id,
          1 AS depth,
          ARRAY[e.emp_id] AS visited
        FROM public.employees e
        WHERE e.emp_org_id = ${orgId}::uuid
          AND e.emp_id = ${trimmedTarget}::uuid
        UNION ALL
        SELECT
          mgr.emp_id,
          mgr.emp_reports_to_emp_id,
          ac.depth + 1 AS depth,
          ac.visited || mgr.emp_id
        FROM public.employees mgr
        INNER JOIN ancestor_chain ac
          ON mgr.emp_id = ac.emp_reports_to_emp_id
        WHERE mgr.emp_org_id = ${orgId}::uuid
          AND ac.depth < 16
          AND NOT (mgr.emp_id = ANY(ac.visited))
      )
      SELECT 1 AS matched
      FROM ancestor_chain
      WHERE emp_reports_to_emp_id = ${actorEmpId}::uuid
      LIMIT 1
    `);

    return (rows as unknown as Array<{ matched?: unknown }>).length > 0;
  };

  const isSubordinate = options?.tx
    ? await runAncestorCheck(options.tx)
    : await withTenantContext(orgId, runAncestorCheck);

  if (!isSubordinate) {
    throw new AuthzError(
      403,
      "403_OUT_OF_REPORTING_TREE",
      "403 Forbidden (403_OUT_OF_REPORTING_TREE): Target employee is outside your direct and indirect reporting tree."
    );
  }
}

/**
 * Enforces Privilege Ceiling (`403_PRIVILEGE_CEILING`) by reusing
 * `validateScopeAssignment()` from `org-governance.ts`, plus OU scope check
 * when `targetOuPath` is supplied.
 */
export function assertPrivilegeCeiling(
  ctx: VerifiedSessionContext,
  targetRank: number,
  targetOuPath?: string
): void {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot mutate tenant member scopes directly."
    );
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts cannot assign security scopes."
    );
  }

  const check = validateScopeAssignment({
    actorRank: ctx.privilegeRank,
    actorMemId: ctx.membership?.memId ?? "actor",
    targetMemId: "target-other",
    targetGroupRank: targetRank,
  });

  if (!check.ok) {
    throw new AuthzError(
      check.httpStatus,
      check.code === "403_SELF_SCOPE_MUTATION"
        ? "403_SELF_APPROVAL_BLOCKED"
        : check.code,
      check.message
    );
  }

  if (targetOuPath !== undefined) {
    assertOuScope(ctx, targetOuPath);
  }
}

/**
 * Enforces `E-02` Anti-Self-Approval (`403_SELF_APPROVAL_BLOCKED`) by reusing
 * `canResolveDtrException()` from `operations-engine.ts`.
 */
export function assertNotSelfApproval(
  ctx: VerifiedSessionContext,
  targetEmpMemId: string
): void {
  const actorMemId = ctx.membership?.memId ?? "";
  const guard = canResolveDtrException({
    actorMemId,
    targetMemId: targetEmpMemId,
  });

  if (!guard.ok) {
    throw new AuthzError(guard.httpStatus, guard.code, guard.message);
  }
}

/**
 * Enforces RA 10173 Sec. 26(b) / NPC AO 2019-010 Health SPI isolation on
 * Pre-Employment Medical Examination (`HEALTH_PEME`) records:
 * - Hard-blocks `PLATFORM_SUPERADMIN` (`403_SUPERADMIN_ZERO_PII_SNOOPING`)
 * - Hard-blocks `PRE_BOARDING` (`403_PRE_BOARDING_SANDBOX_ISOLATED`)
 * - Hard-blocks `PEOPLE_MANAGER` (`403_PEME_MANAGER_BLOCKED`)
 * - Hard-blocks out-of-OU HRBP (`403_OUT_OF_OU_SCOPE`)
 * - Requires AAL2 MFA (`403_AAL2_MFA_REQUIRED`)
 */
export function assertCanAccessPeme(
  ctx: VerifiedSessionContext,
  targetEmpOuPath: string,
  options?: { readonly targetEmpId?: string; readonly allowSelfSubjectCopy?: boolean }
): void {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    const guard = attemptSuperadminTenantPiiAccess({
      targetOrgId: ctx.session.activeOrgId ?? "tenant-isolated",
      resourceType: "HEALTH_PEME",
      actorEmail: ctx.user.email,
    });
    throw new AuthzError(403, guard.code, guard.message);
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions cannot read isolated PEME health records."
    );
  }

  // RA 10173 Sec. 16(c): data-subject copy access to own record when explicitly enabled
  if (
    options?.allowSelfSubjectCopy &&
    options.targetEmpId &&
    ctx.employee?.empId === options.targetEmpId &&
    ctx.capabilities.has("self.vault.view_own")
  ) {
    return;
  }

  if (
    ctx.baseAccessLevel === "PEOPLE_MANAGER" ||
    (ctx.capabilities.has("onboarding.readiness.view_reports") &&
      !ctx.capabilities.has("vault.health_peme.read"))
  ) {
    throw new AuthzError(
      403,
      "403_PEME_MANAGER_BLOCKED",
      "403 Forbidden (403_PEME_MANAGER_BLOCKED): People Managers are strictly blocked from accessing HEALTH_PEME clinical records under RA 10173 Sec. 26(b)."
    );
  }

  if (!ctx.capabilities.has("vault.health_peme.read")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks vault.health_peme.read capability.`
    );
  }

  assertOuScope(ctx, targetEmpOuPath);
  requireAal2(ctx, { forceForAll: true });
}

/**
 * Projects a minimal, safe JSON DTO for `GET /api/auth/session-context`
 * (zero session tokens, zero secrets, zero `emp_job_title`, zero raw SPI).
 */
export function toSessionContextDto(
  ctx: VerifiedSessionContext
): SessionContextDto {
  return {
    authenticated: true,
    user: {
      id: ctx.user.id,
      email: ctx.user.email,
      name: ctx.user.name,
      twoFactorEnabled: ctx.user.twoFactorEnabled,
      isPlatformSuperadmin: ctx.user.isPlatformSuperadmin,
    },
    session: {
      id: ctx.session.id,
      aalLevel: ctx.session.aalLevel,
      isAal2: ctx.session.isAal2,
      requiresAal2: ctx.session.requiresAal2,
      isFresh: ctx.session.isFresh,
      idleTimeoutMins: ctx.session.idleTimeoutMins,
      lastActiveAt: ctx.session.lastActiveAt.toISOString(),
      expiresAt: ctx.session.expiresAt.toISOString(),
    },
    role: {
      kind: ctx.kind,
      baseAccessLevel: ctx.baseAccessLevel,
      groupCode: ctx.roleCode,
      groupName: ctx.roleName,
      privilegeRank: ctx.privilegeRank,
      isDpo: ctx.isDpo,
      isOwner: ctx.isOwner,
      isGlobalScope: ctx.isGlobalScope,
      isOuScopedHr: ctx.isOuScopedHr,
    },
    organization: ctx.activeOrg
      ? {
          id: ctx.activeOrg.orgId,
          slug: ctx.activeOrg.orgSlug,
          name: ctx.activeOrg.orgName,
          jurisdiction: ctx.activeOrg.orgJurisdiction,
          defaultTimezone: ctx.activeOrg.orgDefaultTimezone,
          emailPolicy: ctx.activeOrg.orgEmailPolicy,
          isSandbox: ctx.activeOrg.orgIsSandbox,
        }
      : null,
    ouScope: {
      scopeType: ctx.memberContext?.mgs_scope_type ?? "NONE",
      primaryOuId: ctx.memberContext?.primaryOuId ?? null,
      primaryOuPath: ctx.memberContext?.primaryOuPath ?? null,
      primaryOuName: ctx.memberContext?.primaryOuName ?? null,
      scopedOuPaths: ctx.memberContext?.scopedOuPaths ?? [],
    },
    entitlements: ctx.entitlements
      ? {
          status: ctx.entitlements.status,
          maxActiveEmployees: ctx.entitlements.maxActiveEmployees,
          maxOrgUnits: ctx.entitlements.maxOrgUnits,
          maxStorageBytes: ctx.entitlements.maxStorageBytes,
          maxFileBytes: ctx.entitlements.maxFileBytes,
          maxOutboundEmails: ctx.entitlements.maxOutboundEmails,
          canUseWebhooks: ctx.entitlements.canUseWebhooks,
          canUseCustomGroups: ctx.entitlements.canUseCustomGroups,
          canUseCorporateDomainLock: ctx.entitlements.canUseCorporateDomainLock,
          canUseBulkCsv: ctx.entitlements.canUseBulkCsv,
          trialExtended: ctx.entitlements.trialExtended,
          expiresAt: ctx.entitlements.expiresAt
            ? ctx.entitlements.expiresAt.toISOString()
            : null,
          archivePurgeAt: ctx.entitlements.archivePurgeAt
            ? ctx.entitlements.archivePurgeAt.toISOString()
            : null,
        }
      : null,
    authorizedRoutes: ctx.authorizedRoutes,
    homeRoute: ctx.homeRoute,
  };
}
