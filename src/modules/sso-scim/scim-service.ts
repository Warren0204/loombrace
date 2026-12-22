import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { users } from "@/db/schema/01-auth";
import {
  organizationDomains,
  organizationEntitlements,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  membershipGroupScopes,
  organizationMemberships,
  orgUnits,
  permissionGroups,
} from "@/db/schema/03-identity-org";
import {
  scimDirectoryLinks,
  scimTokens,
} from "@/db/schema/11-enterprise-sso-scim";
import {
  withPreTenantLookupContext,
  withTenantContext,
} from "@/db/tenant-context";
import { resolveAppBaseUrl } from "@/lib/auth";
import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import {
  addChildOrgUnit,
  renameOrgUnit as renameOrgUnitInTree,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";
import {
  buildScimResourceTypes,
  buildScimSchemas,
  buildScimServiceProviderConfig,
  containsElevatedScimRole,
  hashScimBearerToken,
  parseScimFilter,
  parseScimPatchOperations,
  SCIM_CONTENT_TYPE,
  SCIM_ENTERPRISE_USER_SCHEMA_URI,
  serializeScimError,
  serializeScimGroup,
  serializeScimListResponse,
  serializeScimUser,
  SsoScimEngineError,
  verifyScimTokenHash,
} from "@/lib/workspace/sso-scim-engine";
import {
  assertTenantEntitlementWritable,
  evaluateTrialActivationMilestone,
} from "@/modules/billing/entitlements";
import { writeAuditLog } from "@/modules/compliance/audit-outbox";
import { executeAtomicOffboardingKillSwitchInTx } from "@/modules/identity/service";
import {
  extractTrustedRequestMeta,
  ModuleError,
  NO_STORE_HEADERS,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

export const SCIM_HEADERS = {
  ...NO_STORE_HEADERS,
  "Content-Type": SCIM_CONTENT_TYPE,
} as const;

export interface AuthenticatedScimContext {
  readonly orgId: string;
  readonly scmId: string;
  readonly scmName: string;
  readonly scimBaseUrl: string;
  readonly requestMeta: TrustedRequestMeta;
}

export class ScimProtocolError extends Error {
  readonly httpStatus: number;
  readonly scimType?: string;

  constructor(httpStatus: number, message: string, scimType?: string) {
    super(message);
    this.name = "ScimProtocolError";
    this.httpStatus = httpStatus;
    this.scimType = scimType;
  }

  toResponse(): NextResponse {
    return new NextResponse(
      JSON.stringify(serializeScimError(this.httpStatus, this.message, this.scimType)),
      { status: this.httpStatus, headers: SCIM_HEADERS }
    );
  }
}

export function scimJsonResponse(payload: unknown, status: number = 200): NextResponse {
  return new NextResponse(JSON.stringify(payload), {
    status,
    headers: SCIM_HEADERS,
  });
}

export function handleScimError(error: unknown): NextResponse {
  if (error instanceof ScimProtocolError) {
    return error.toResponse();
  }
  if (error instanceof SsoScimEngineError) {
    const scimType =
      error.code === "400_INVALID_SCIM_FILTER"
        ? "invalidFilter"
        : error.code === "400_INVALID_SCIM_PATCH"
          ? "invalidValue"
          : undefined;
    return new NextResponse(
      JSON.stringify(serializeScimError(error.httpStatus, error.message, scimType)),
      { status: error.httpStatus, headers: SCIM_HEADERS }
    );
  }
  if (error instanceof ModuleError) {
    const scimType =
      error.code === "409_CONFLICT" ||
      error.code === "409_DUPLICATE_EMAIL"
        ? "uniqueness"
        : error.code === "409_ALREADY_TERMINATED"
          ? "mutability"
          : undefined;
    return new NextResponse(
      JSON.stringify(serializeScimError(error.httpStatus, error.message, scimType)),
      { status: error.httpStatus, headers: SCIM_HEADERS }
    );
  }
  return new NextResponse(
    JSON.stringify(serializeScimError(500, "Internal SCIM directory service error.")),
    { status: 500, headers: SCIM_HEADERS }
  );
}

/**
 * Authenticates an incoming RFC 7644 SCIM 2.0 request strictly via a
 * READ-ONLY `withPreTenantLookupContext` SHA-256 lookup + `timingSafeEqual`,
 * then updates `scm_last_used_at`/`scm_last_used_ip` and verifies entitlements
 * strictly inside `withTenantContext(orgId)`.
 */
export async function authenticateScimRequest(
  request: Request,
  options: { readonly write: boolean }
): Promise<AuthenticatedScimContext> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    throw new ScimProtocolError(
      401,
      "Missing or malformed Authorization: Bearer SCIM token."
    );
  }

  const rawToken = match[1];
  const candidateHash = hashScimBearerToken(rawToken);
  const requestMeta = extractTrustedRequestMeta(request.headers);

  // Strictly READ-ONLY pre-tenant lookup
  const tokenMeta = await withPreTenantLookupContext(async (tx) => {
    const [row] = await tx
      .select({
        scmId: scimTokens.scmId,
        scmOrgId: scimTokens.scmOrgId,
        scmName: scimTokens.scmName,
        scmTokenHash: scimTokens.scmTokenHash,
        scmStatus: scimTokens.scmStatus,
        scmExpiresAt: scimTokens.scmExpiresAt,
      })
      .from(scimTokens)
      .where(eq(scimTokens.scmTokenHash, candidateHash))
      .limit(1);
    return row ?? null;
  });

  if (!tokenMeta || !verifyScimTokenHash(rawToken, tokenMeta.scmTokenHash)) {
    throw new ScimProtocolError(401, "Invalid SCIM bearer token.");
  }

  if (tokenMeta.scmStatus !== "ACTIVE") {
    throw new ScimProtocolError(401, "SCIM bearer token has been revoked or expired.");
  }

  if (
    tokenMeta.scmExpiresAt !== null &&
    tokenMeta.scmExpiresAt.getTime() <= Date.now()
  ) {
    throw new ScimProtocolError(401, "SCIM bearer token has expired.");
  }

  await withTenantContext(tokenMeta.scmOrgId, async (tx) => {
    const [entRow] = await tx
      .select({
        entStatus: organizationEntitlements.entStatus,
        entOverridesJson: organizationEntitlements.entOverridesJson,
      })
      .from(organizationEntitlements)
      .where(eq(organizationEntitlements.entOrgId, tokenMeta.scmOrgId))
      .limit(1);

    const overrides = (entRow?.entOverridesJson ?? {}) as Record<string, unknown>;
    if (overrides.scim_enabled === false) {
      throw new ScimProtocolError(
        403,
        "403 Forbidden (403_SCIM_DISABLED): SCIM 2.0 provisioning is disabled in organization entitlements."
      );
    }

    if (options.write) {
      await assertTenantEntitlementWritable(tx, tokenMeta.scmOrgId, {
        actorUsrId: null,
        requestMeta,
      });
    } else if (entRow?.entStatus === "SUSPENDED") {
      throw new ScimProtocolError(
        403,
        "403 Forbidden (403_TENANT_SUSPENDED): Organization is suspended."
      );
    }

    await tx
      .update(scimTokens)
      .set({
        scmLastUsedAt: new Date(),
        scmLastUsedIp: requestMeta.ipAddress?.slice(0, 64) ?? null,
        scmUpdatedAt: new Date(),
      })
      .where(
        and(
          eq(scimTokens.scmId, tokenMeta.scmId),
          eq(scimTokens.scmOrgId, tokenMeta.scmOrgId)
        )
      );
  });

  return {
    orgId: tokenMeta.scmOrgId,
    scmId: tokenMeta.scmId,
    scmName: tokenMeta.scmName,
    scimBaseUrl: `${resolveAppBaseUrl()}/api/scim/v2`,
    requestMeta,
  };
}

export async function getScimServiceProviderConfig(
  scimCtx: AuthenticatedScimContext
) {
  return buildScimServiceProviderConfig(scimCtx.scimBaseUrl);
}

export async function getScimSchemas(scimCtx: AuthenticatedScimContext) {
  return buildScimSchemas(scimCtx.scimBaseUrl);
}

export async function getScimResourceTypes(scimCtx: AuthenticatedScimContext) {
  return buildScimResourceTypes(scimCtx.scimBaseUrl);
}

function parseEmailFromScimPayload(body: Record<string, unknown>): string {
  if (typeof body.userName === "string" && body.userName.trim()) {
    return body.userName.trim().toLowerCase();
  }
  if (Array.isArray(body.emails)) {
    const primary = body.emails.find(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        (entry as Record<string, unknown>).primary === true
    ) as Record<string, unknown> | undefined;
    const candidate =
      (typeof primary?.value === "string" ? primary.value : null) ??
      (body.emails[0] &&
      typeof body.emails[0] === "object" &&
      typeof (body.emails[0] as Record<string, unknown>).value === "string"
        ? ((body.emails[0] as Record<string, unknown>).value as string)
        : null);
    if (candidate) return candidate.trim().toLowerCase();
  }
  return "";
}

function parseNameFromScimPayload(
  body: Record<string, unknown>,
  fallbackEmail: string
): string {
  if (typeof body.displayName === "string" && body.displayName.trim().length >= 2) {
    return body.displayName.trim().slice(0, 160);
  }
  if (body.name && typeof body.name === "object") {
    const nameObj = body.name as Record<string, unknown>;
    if (
      typeof nameObj.formatted === "string" &&
      nameObj.formatted.trim().length >= 2
    ) {
      return nameObj.formatted.trim().slice(0, 160);
    }
    const combined = [nameObj.givenName, nameObj.familyName]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .join(" ")
      .trim();
    if (combined.length >= 2) {
      return combined.slice(0, 160);
    }
  }
  return (fallbackEmail.split("@")[0] ?? "Directory User").slice(0, 160);
}

function parseDepartmentFromScimPayload(
  body: Record<string, unknown>
): string | null {
  const ext = body[SCIM_ENTERPRISE_USER_SCHEMA_URI];
  if (ext && typeof ext === "object") {
    const dept = (ext as Record<string, unknown>).department;
    if (typeof dept === "string" && dept.trim().length > 0) {
      return dept.trim();
    }
  }
  return null;
}

function assertNoElevatedRoles(body: unknown): void {
  if (containsElevatedScimRole(body)) {
    throw new ScimProtocolError(
      403,
      "403 Forbidden (403_SCIM_PRIVILEGE_CEILING): SCIM provisioning cannot assign or elevate privileged roles (ORG_OWNER, PEOPLE_ADMIN, PLATFORM_SUPERADMIN)."
    );
  }
}

export async function listScimUsers(
  scimCtx: AuthenticatedScimContext,
  searchParams: URLSearchParams
): Promise<Record<string, unknown>> {
  const filter = parseScimFilter(searchParams.get("filter"));
  const startIndex = Math.max(
    1,
    Number.parseInt(searchParams.get("startIndex") ?? "1", 10) || 1
  );
  const count = Math.min(
    100,
    Math.max(1, Number.parseInt(searchParams.get("count") ?? "50", 10) || 50)
  );

  return withTenantContext(scimCtx.orgId, async (tx) => {
    const [empRows, ouRows, linkRows] = await Promise.all([
      tx
        .select()
        .from(employees)
        .where(eq(employees.empOrgId, scimCtx.orgId))
        .orderBy(asc(employees.empCreatedAt)),
      tx.select().from(orgUnits).where(eq(orgUnits.ouOrgId, scimCtx.orgId)),
      tx
        .select()
        .from(scimDirectoryLinks)
        .where(
          and(
            eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
            eq(scimDirectoryLinks.sclResourceType, "USER")
          )
        ),
    ]);

    const ouNameById = new Map(ouRows.map((u) => [u.ouId, u.ouName]));
    const extIdByEmpId = new Map(
      linkRows
        .filter((l) => l.sclEmpId)
        .map((l) => [l.sclEmpId!, l.sclExternalId])
    );

    const mapped = empRows.map((emp) => ({
      empId: emp.empId,
      externalId: extIdByEmpId.get(emp.empId) ?? null,
      userName: (emp.empWorkEmail ?? emp.empPersonalEmail ?? "").toLowerCase(),
      legalFullName: emp.empLegalFullName,
      jobTitle: emp.empJobTitle,
      active: emp.empLifecycleStatus !== "TERMINATED",
      departmentName: ouNameById.get(emp.empOuId) ?? null,
      createdAt: emp.empCreatedAt,
      updatedAt: emp.empUpdatedAt,
    }));

    const filtered = mapped.filter((item) => {
      if (!filter) return true;
      if (filter.field === "userName") {
        return item.userName === filter.value.trim().toLowerCase();
      }
      if (filter.field === "externalId") {
        return item.externalId === filter.value;
      }
      if (filter.field === "displayName") {
        return item.legalFullName.toLowerCase() === filter.value.toLowerCase();
      }
      if (filter.field === "active") {
        return item.active === filter.value;
      }
      return true;
    });

    const slice = filtered.slice(startIndex - 1, startIndex - 1 + count);
    return serializeScimListResponse({
      resources: slice.map((row) => serializeScimUser(row, scimCtx.scimBaseUrl)),
      totalResults: filtered.length,
      startIndex,
    });
  });
}

export async function getScimUser(
  scimCtx: AuthenticatedScimContext,
  empId: string
): Promise<Record<string, unknown>> {
  return withTenantContext(scimCtx.orgId, async (tx) => {
    const [emp] = await tx
      .select()
      .from(employees)
      .where(
        and(eq(employees.empOrgId, scimCtx.orgId), eq(employees.empId, empId))
      )
      .limit(1);

    if (!emp) {
      throw new ScimProtocolError(404, `SCIM User "${empId}" not found.`);
    }

    const [[ou], [link]] = await Promise.all([
      tx
        .select({ ouName: orgUnits.ouName })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, emp.empOuId))
        .limit(1),
      tx
        .select({ sclExternalId: scimDirectoryLinks.sclExternalId })
        .from(scimDirectoryLinks)
        .where(
          and(
            eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
            eq(scimDirectoryLinks.sclResourceType, "USER"),
            eq(scimDirectoryLinks.sclEmpId, emp.empId)
          )
        )
        .limit(1),
    ]);

    return serializeScimUser(
      {
        empId: emp.empId,
        externalId: link?.sclExternalId ?? null,
        userName: (emp.empWorkEmail ?? emp.empPersonalEmail ?? "").toLowerCase(),
        legalFullName: emp.empLegalFullName,
        jobTitle: emp.empJobTitle,
        active: emp.empLifecycleStatus !== "TERMINATED",
        departmentName: ou?.ouName ?? null,
        createdAt: emp.empCreatedAt,
        updatedAt: emp.empUpdatedAt,
      },
      scimCtx.scimBaseUrl
    );
  });
}

export async function createScimUser(
  scimCtx: AuthenticatedScimContext,
  rawBody: unknown
): Promise<Record<string, unknown>> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new ScimProtocolError(400, "SCIM User payload must be a JSON object.", "invalidValue");
  }
  const body = rawBody as Record<string, unknown>;
  assertNoElevatedRoles(body);

  const email = parseEmailFromScimPayload(body);
  if (!isValidEmailSyntax(email)) {
    throw new ScimProtocolError(
      400,
      "A valid email address is required in userName.",
      "invalidValue"
    );
  }
  if (isSharedMailboxEmail(email)) {
    throw new ScimProtocolError(
      422,
      "Shared or role-based mailboxes cannot be provisioned as accountable users.",
      "invalidValue"
    );
  }

  const legalFullName = parseNameFromScimPayload(body, email);
  const jobTitle =
    typeof body.title === "string" && body.title.trim().length > 0
      ? body.title.trim().slice(0, 160)
      : "Team Member";
  const externalId =
    typeof body.externalId === "string" && body.externalId.trim().length > 0
      ? body.externalId.trim().slice(0, 256)
      : `scim-${randomUUID().slice(0, 12)}`;
  const departmentName = parseDepartmentFromScimPayload(body);

  return withTenantContext(scimCtx.orgId, async (tx) => {
    // 1. Lock organization_entitlements for atomic seat-cap enforcement
    const lockRows = await tx.execute(sql`
      SELECT ent_max_active_employees
      FROM public.organization_entitlements
      WHERE ent_org_id = ${scimCtx.orgId}::uuid
      FOR UPDATE
    `);
    const maxEmployees = Number(
      (lockRows as unknown as Array<{ ent_max_active_employees?: unknown }>)[0]
        ?.ent_max_active_employees ?? 0
    );

    const [verifiedDomains, activeEmpRows, allUnits, [employeeGroup]] =
      await Promise.all([
        tx
          .select()
          .from(organizationDomains)
          .where(
            and(
              eq(organizationDomains.dmnOrgId, scimCtx.orgId),
              eq(organizationDomains.dmnIsVerified, true)
            )
          ),
        tx
          .select({
            empId: employees.empId,
            empWorkEmail: employees.empWorkEmail,
            empPersonalEmail: employees.empPersonalEmail,
            empLifecycleStatus: employees.empLifecycleStatus,
          })
          .from(employees)
          .where(eq(employees.empOrgId, scimCtx.orgId)),
        tx
          .select()
          .from(orgUnits)
          .where(
            and(
              eq(orgUnits.ouOrgId, scimCtx.orgId),
              isNull(orgUnits.ouArchivedAt)
            )
          )
          .orderBy(asc(orgUnits.ouDepth), asc(orgUnits.ouMaterializedPath)),
        tx
          .select({ grpId: permissionGroups.grpId })
          .from(permissionGroups)
          .where(
            and(
              eq(permissionGroups.grpOrgId, scimCtx.orgId),
              eq(permissionGroups.grpCode, "EMPLOYEE")
            )
          )
          .limit(1),
      ]);

    // 2. Enforce verified corporate domain match
    const emailDomain = email.slice(email.lastIndexOf("@") + 1);
    const allowedDomains = new Set(
      verifiedDomains.map((d) => d.dmnHostname.toLowerCase())
    );
    if (!allowedDomains.has(emailDomain)) {
      throw new ScimProtocolError(
        403,
        `Email domain "@${emailDomain}" does not match a verified corporate domain for this organization.`,
        "invalidValue"
      );
    }

    // 3. Enforce seat cap
    const activeCount = activeEmpRows.filter(
      (e) => e.empLifecycleStatus === "ACTIVE"
    ).length;
    if (activeCount >= maxEmployees) {
      throw new ScimProtocolError(
        409,
        `409 Conflict (409_SEAT_CAP_EXCEEDED): Active employee seat limit (${maxEmployees}) reached.`,
        "tooMany"
      );
    }

    // 4. Duplicate email / externalId checks in tenant
    if (
      activeEmpRows.some(
        (e) =>
          (e.empWorkEmail ?? "").toLowerCase() === email ||
          (e.empPersonalEmail ?? "").toLowerCase() === email
      )
    ) {
      throw new ScimProtocolError(
        409,
        `User "${email}" already exists in this organization.`,
        "uniqueness"
      );
    }

    const [dupLink] = await tx
      .select({ sclId: scimDirectoryLinks.sclId })
      .from(scimDirectoryLinks)
      .where(
        and(
          eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
          eq(scimDirectoryLinks.sclResourceType, "USER"),
          eq(scimDirectoryLinks.sclExternalId, externalId)
        )
      )
      .limit(1);
    if (dupLink) {
      throw new ScimProtocolError(
        409,
        `SCIM externalId "${externalId}" is already linked in this organization.`,
        "uniqueness"
      );
    }

    // 5. Resolve or safely create global users row (never mutate superadmin/password!)
    const [existingGlobalUser] = await tx
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existingGlobalUser?.usrIsPlatformSuperadmin) {
      throw new ScimProtocolError(
        403,
        "403 Forbidden (403_SCIM_PRIVILEGE_CEILING): Cannot provision a Platform Superadmin identity into a tenant directory."
      );
    }

    if (existingGlobalUser) {
      const [existingMem] = await tx
        .select({ memId: organizationMemberships.memId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.memOrgId, scimCtx.orgId),
            eq(organizationMemberships.memUsrId, existingGlobalUser.id)
          )
        )
        .limit(1);
      if (existingMem) {
        throw new ScimProtocolError(
          409,
          `An organization membership already exists for "${email}".`,
          "uniqueness"
        );
      }
    }

    const rootOu = allUnits.find((u) => u.ouDepth === 0) ?? allUnits[0];
    if (!employeeGroup || !rootOu) {
      throw new ScimProtocolError(
        500,
        "Tenant EMPLOYEE permission group or root organization unit is missing."
      );
    }

    const matchedOu = departmentName
      ? allUnits.find(
          (u) =>
            u.ouName.toLowerCase() === departmentName.toLowerCase() ||
            u.ouSlug.toLowerCase() === departmentName.toLowerCase()
        )
      : undefined;
    const targetOu = matchedOu ?? rootOu;

    const userId =
      existingGlobalUser?.id ??
      (
        await tx
          .insert(users)
          .values({
            email,
            emailVerified: true,
            name: legalFullName,
            twoFactorEnabled: false,
            usrIsPlatformSuperadmin: false,
          })
          .returning({ id: users.id })
      )[0]!.id;

    // 6. Strictly provision at EMPLOYEE base access level + SELF scope
    const [mem] = await tx
      .insert(organizationMemberships)
      .values({
        memOrgId: scimCtx.orgId,
        memUsrId: userId,
        memBaseAccessLevel: "EMPLOYEE",
        memStatus: "ACTIVE",
        memPrimaryGrpId: employeeGroup.grpId,
        memIsDpo: false,
        memIsBreakGlass: false,
        memIdleTimeoutMins: 60,
      })
      .returning();

    await tx.insert(membershipGroupScopes).values({
      mgsOrgId: scimCtx.orgId,
      mgsMemId: mem.memId,
      mgsGrpId: employeeGroup.grpId,
      mgsScopeType: "SELF",
      mgsOuId: targetOu.ouId,
      mgsIncludeChildren: false,
    });

    const empCode = `SCIM-${randomUUID().slice(0, 8).toUpperCase()}`;
    const [emp] = await tx
      .insert(employees)
      .values({
        empOrgId: scimCtx.orgId,
        empMemId: mem.memId,
        empOuId: targetOu.ouId,
        empCode,
        empLegalFullName: legalFullName,
        empJobTitle: jobTitle,
        empWorkEmail: email,
        empWorkTimezone: targetOu.ouDefaultTimezone ?? "Asia/Manila",
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
        empActualStartDate: new Date().toISOString().slice(0, 10),
      })
      .returning();

    await tx.insert(scimDirectoryLinks).values({
      sclOrgId: scimCtx.orgId,
      sclResourceType: "USER",
      sclExternalId: externalId,
      sclEmpId: emp.empId,
      sclOuId: null,
    });

    await writeAuditLog(tx, {
      orgId: scimCtx.orgId,
      actorUsrId: null,
      actorMemId: null,
      actorType: "SYSTEM",
      action: "SCIM_USER_PROVISIONED",
      entityTable: "employees",
      entityId: emp.empId,
      ouId: targetOu.ouId,
      outcome: "ALLOWED",
      requestMeta: scimCtx.requestMeta,
      beforeJson: null,
      afterJson: {
        scm_id: scimCtx.scmId,
        scm_name: scimCtx.scmName,
        emp_code: emp.empCode,
        emp_work_email: email,
        scl_external_id: externalId,
        mem_base_access_level: "EMPLOYEE",
        summary: `SCIM (${scimCtx.scmName}) provisioned ${legalFullName} (${email}) at EMPLOYEE access level in ${targetOu.ouName}.`,
      },
    });

    await evaluateTrialActivationMilestone(
      tx,
      scimCtx.orgId,
      null,
      "STAFF_ONBOARDED_2_PLUS",
      scimCtx.requestMeta
    );

    return serializeScimUser(
      {
        empId: emp.empId,
        externalId,
        userName: email,
        legalFullName: emp.empLegalFullName,
        jobTitle: emp.empJobTitle,
        active: true,
        departmentName: targetOu.ouName,
        createdAt: emp.empCreatedAt,
        updatedAt: emp.empUpdatedAt,
      },
      scimCtx.scimBaseUrl
    );
  });
}

async function applyScimUserUpdate(
  scimCtx: AuthenticatedScimContext,
  empId: string,
  updates: {
    readonly active?: boolean;
    readonly legalFullName?: string;
    readonly jobTitle?: string;
    readonly externalId?: string;
    readonly departmentName?: string;
  }
): Promise<Record<string, unknown>> {
  return withTenantContext(scimCtx.orgId, async (tx) => {
    const [targetEmp] = await tx
      .select()
      .from(employees)
      .where(
        and(eq(employees.empOrgId, scimCtx.orgId), eq(employees.empId, empId))
      )
      .limit(1);

    if (!targetEmp) {
      throw new ScimProtocolError(404, `SCIM User "${empId}" not found.`);
    }

    // Block reactivating already-TERMINATED employees to preserve 201 retention clocks
    if (
      updates.active === true &&
      targetEmp.empLifecycleStatus === "TERMINATED"
    ) {
      throw new ScimProtocolError(
        409,
        "409 Conflict (409_SCIM_REACTIVATION_BLOCKED): Terminated employees cannot be reactivated via SCIM directory sync; preserve statutory 201 retention records and create a new onboarding record instead.",
        "mutability"
      );
    }

    // Deprovisioning invokes the shared atomic 4-step kill switch!
    if (
      updates.active === false &&
      targetEmp.empLifecycleStatus !== "TERMINATED"
    ) {
      await executeAtomicOffboardingKillSwitchInTx(tx, {
        scimActor: { scmId: scimCtx.scmId, scmName: scimCtx.scmName },
        orgId: scimCtx.orgId,
        empId: targetEmp.empId,
        replacementManagerEmpId: null,
        requestMeta: scimCtx.requestMeta,
        skipEntitlementCheck: true,
      });
    } else if (
      updates.legalFullName !== undefined ||
      updates.jobTitle !== undefined ||
      updates.departmentName !== undefined
    ) {
      let nextOuId = targetEmp.empOuId;
      if (updates.departmentName) {
        const allUnits = await tx
          .select()
          .from(orgUnits)
          .where(
            and(
              eq(orgUnits.ouOrgId, scimCtx.orgId),
              isNull(orgUnits.ouArchivedAt)
            )
          );
        const matched = allUnits.find(
          (u) =>
            u.ouName.toLowerCase() === updates.departmentName!.toLowerCase() ||
            u.ouSlug.toLowerCase() === updates.departmentName!.toLowerCase()
        );
        if (matched) {
          nextOuId = matched.ouId;
        }
      }

      await tx
        .update(employees)
        .set({
          empLegalFullName: updates.legalFullName ?? targetEmp.empLegalFullName,
          empJobTitle: updates.jobTitle ?? targetEmp.empJobTitle,
          empOuId: nextOuId,
          empUpdatedAt: new Date(),
        })
        .where(eq(employees.empId, targetEmp.empId));

      await writeAuditLog(tx, {
        orgId: scimCtx.orgId,
        actorUsrId: null,
        actorMemId: null,
        actorType: "SYSTEM",
        action: "SCIM_USER_UPDATED",
        entityTable: "employees",
        entityId: targetEmp.empId,
        ouId: nextOuId,
        outcome: "ALLOWED",
        requestMeta: scimCtx.requestMeta,
        afterJson: {
          scm_id: scimCtx.scmId,
          scm_name: scimCtx.scmName,
          summary: `SCIM (${scimCtx.scmName}) updated user attributes for ${targetEmp.empCode}.`,
        },
      });
    }

    if (updates.externalId) {
      const [existingLink] = await tx
        .select()
        .from(scimDirectoryLinks)
        .where(
          and(
            eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
            eq(scimDirectoryLinks.sclResourceType, "USER"),
            eq(scimDirectoryLinks.sclEmpId, targetEmp.empId)
          )
        )
        .limit(1);

      if (existingLink) {
        await tx
          .update(scimDirectoryLinks)
          .set({
            sclExternalId: updates.externalId,
            sclLastSyncedAt: new Date(),
            sclUpdatedAt: new Date(),
          })
          .where(eq(scimDirectoryLinks.sclId, existingLink.sclId));
      } else {
        await tx.insert(scimDirectoryLinks).values({
          sclOrgId: scimCtx.orgId,
          sclResourceType: "USER",
          sclExternalId: updates.externalId,
          sclEmpId: targetEmp.empId,
          sclOuId: null,
        });
      }
    }

    const [freshEmp] = await tx
      .select()
      .from(employees)
      .where(eq(employees.empId, empId))
      .limit(1);
    const [[ou], [link]] = await Promise.all([
      tx
        .select({ ouName: orgUnits.ouName })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, freshEmp.empOuId))
        .limit(1),
      tx
        .select({ sclExternalId: scimDirectoryLinks.sclExternalId })
        .from(scimDirectoryLinks)
        .where(
          and(
            eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
            eq(scimDirectoryLinks.sclResourceType, "USER"),
            eq(scimDirectoryLinks.sclEmpId, freshEmp.empId)
          )
        )
        .limit(1),
    ]);

    return serializeScimUser(
      {
        empId: freshEmp.empId,
        externalId: link?.sclExternalId ?? null,
        userName: (
          freshEmp.empWorkEmail ??
          freshEmp.empPersonalEmail ??
          ""
        ).toLowerCase(),
        legalFullName: freshEmp.empLegalFullName,
        jobTitle: freshEmp.empJobTitle,
        active: freshEmp.empLifecycleStatus !== "TERMINATED",
        departmentName: ou?.ouName ?? null,
        createdAt: freshEmp.empCreatedAt,
        updatedAt: freshEmp.empUpdatedAt,
      },
      scimCtx.scimBaseUrl
    );
  });
}

export async function replaceScimUser(
  scimCtx: AuthenticatedScimContext,
  empId: string,
  rawBody: unknown
): Promise<Record<string, unknown>> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new ScimProtocolError(400, "SCIM PUT User body must be a JSON object.");
  }
  const body = rawBody as Record<string, unknown>;
  assertNoElevatedRoles(body);

  return applyScimUserUpdate(scimCtx, empId, {
    active: typeof body.active === "boolean" ? body.active : undefined,
    legalFullName:
      typeof body.displayName === "string" && body.displayName.trim().length >= 2
        ? body.displayName.trim().slice(0, 160)
        : undefined,
    jobTitle:
      typeof body.title === "string" && body.title.trim().length > 0
        ? body.title.trim().slice(0, 160)
        : undefined,
    externalId:
      typeof body.externalId === "string" && body.externalId.trim().length > 0
        ? body.externalId.trim().slice(0, 256)
        : undefined,
    departmentName: parseDepartmentFromScimPayload(body) ?? undefined,
  });
}

export async function patchScimUser(
  scimCtx: AuthenticatedScimContext,
  empId: string,
  rawBody: unknown
): Promise<Record<string, unknown>> {
  assertNoElevatedRoles(rawBody);
  const ops = parseScimPatchOperations(rawBody);

  let active: boolean | undefined;
  let legalFullName: string | undefined;
  let givenName: string | undefined;
  let familyName: string | undefined;
  let jobTitle: string | undefined;
  let externalId: string | undefined;
  let departmentName: string | undefined;

  for (const op of ops) {
    const pathLower = (op.path ?? "").toLowerCase();
    if (!pathLower && op.value && typeof op.value === "object") {
      const obj = op.value as Record<string, unknown>;
      if (typeof obj.active === "boolean") active = obj.active;
      if (typeof obj.displayName === "string" && obj.displayName.trim()) {
        legalFullName = obj.displayName.trim().slice(0, 160);
      }
      if (typeof obj.title === "string" && obj.title.trim()) {
        jobTitle = obj.title.trim().slice(0, 160);
      }
      if (typeof obj.externalId === "string" && obj.externalId.trim()) {
        externalId = obj.externalId.trim().slice(0, 256);
      }
      const extDept = parseDepartmentFromScimPayload(obj);
      if (extDept) departmentName = extDept;
      continue;
    }

    if (pathLower === "active" && typeof op.value === "boolean") {
      active = op.value;
    } else if (pathLower === "displayname" && typeof op.value === "string") {
      legalFullName = op.value.trim().slice(0, 160);
    } else if (pathLower === "name.givenname" && typeof op.value === "string") {
      givenName = op.value.trim();
    } else if (pathLower === "name.familyname" && typeof op.value === "string") {
      familyName = op.value.trim();
    } else if (pathLower === "title" && typeof op.value === "string") {
      jobTitle = op.value.trim().slice(0, 160);
    } else if (pathLower === "externalid" && typeof op.value === "string") {
      externalId = op.value.trim().slice(0, 256);
    } else if (pathLower.endsWith("department") && typeof op.value === "string") {
      departmentName = op.value.trim();
    }
  }

  if (!legalFullName && (givenName || familyName)) {
    legalFullName = [givenName, familyName].filter(Boolean).join(" ").trim();
  }

  return applyScimUserUpdate(scimCtx, empId, {
    active,
    legalFullName,
    jobTitle,
    externalId,
    departmentName,
  });
}

export async function deleteScimUser(
  scimCtx: AuthenticatedScimContext,
  empId: string
): Promise<void> {
  await withTenantContext(scimCtx.orgId, async (tx) => {
    await executeAtomicOffboardingKillSwitchInTx(tx, {
      scimActor: { scmId: scimCtx.scmId, scmName: scimCtx.scmName },
      orgId: scimCtx.orgId,
      empId,
      replacementManagerEmpId: null,
      requestMeta: scimCtx.requestMeta,
      skipEntitlementCheck: true,
    });
  });
}

// =============================================================================
// SCIM 2.0 Groups (Strictly mapped to tenant `org_units` — zero AuthZ grants)
// =============================================================================

function mapDbUnitsToSetupUnits(
  rows: readonly (typeof orgUnits.$inferSelect)[]
): SetupOrgUnit[] {
  return rows.map((row) => ({
    ou_id: row.ouId,
    ou_org_id: row.ouOrgId,
    ou_parent_id: row.ouParentOuId,
    ou_name: row.ouName,
    ou_slug: row.ouSlug,
    ou_materialized_path: row.ouMaterializedPath,
    ou_depth: row.ouDepth,
    ou_is_root: row.ouIsRoot,
  }));
}

export async function listScimGroups(
  scimCtx: AuthenticatedScimContext,
  searchParams: URLSearchParams
): Promise<Record<string, unknown>> {
  const filter = parseScimFilter(searchParams.get("filter"));
  const startIndex = Math.max(
    1,
    Number.parseInt(searchParams.get("startIndex") ?? "1", 10) || 1
  );
  const count = Math.min(
    100,
    Math.max(1, Number.parseInt(searchParams.get("count") ?? "50", 10) || 50)
  );

  return withTenantContext(scimCtx.orgId, async (tx) => {
    const [unitRows, empRows, linkRows] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(
          and(
            eq(orgUnits.ouOrgId, scimCtx.orgId),
            isNull(orgUnits.ouArchivedAt)
          )
        )
        .orderBy(asc(orgUnits.ouDepth), asc(orgUnits.ouMaterializedPath)),
      tx
        .select({
          empId: employees.empId,
          empOuId: employees.empOuId,
          empLegalFullName: employees.empLegalFullName,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(eq(employees.empOrgId, scimCtx.orgId)),
      tx
        .select()
        .from(scimDirectoryLinks)
        .where(
          and(
            eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
            eq(scimDirectoryLinks.sclResourceType, "GROUP")
          )
        ),
    ]);

    const extByOuId = new Map(
      linkRows.filter((l) => l.sclOuId).map((l) => [l.sclOuId!, l.sclExternalId])
    );

    const mapped = unitRows.map((ou) => ({
      ouId: ou.ouId,
      externalId: extByOuId.get(ou.ouId) ?? null,
      displayName: ou.ouName,
      materializedPath: ou.ouMaterializedPath,
      members: empRows
        .filter(
          (e) =>
            e.empOuId === ou.ouId && e.empLifecycleStatus !== "TERMINATED"
        )
        .map((e) => ({ empId: e.empId, display: e.empLegalFullName })),
      createdAt: ou.ouCreatedAt,
      updatedAt: ou.ouUpdatedAt,
    }));

    const filtered = mapped.filter((item) => {
      if (!filter) return true;
      if (filter.field === "displayName") {
        return item.displayName.toLowerCase() === filter.value.toLowerCase();
      }
      if (filter.field === "externalId") {
        return item.externalId === filter.value;
      }
      return true;
    });

    const slice = filtered.slice(startIndex - 1, startIndex - 1 + count);
    return serializeScimListResponse({
      resources: slice.map((g) => serializeScimGroup(g, scimCtx.scimBaseUrl)),
      totalResults: filtered.length,
      startIndex,
    });
  });
}

export async function getScimGroup(
  scimCtx: AuthenticatedScimContext,
  ouId: string
): Promise<Record<string, unknown>> {
  return withTenantContext(scimCtx.orgId, async (tx) => {
    const [ou] = await tx
      .select()
      .from(orgUnits)
      .where(
        and(
          eq(orgUnits.ouOrgId, scimCtx.orgId),
          eq(orgUnits.ouId, ouId),
          isNull(orgUnits.ouArchivedAt)
        )
      )
      .limit(1);
    if (!ou) {
      throw new ScimProtocolError(404, `SCIM Group "${ouId}" not found.`);
    }

    const [empRows, [link]] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empLegalFullName: employees.empLegalFullName,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, scimCtx.orgId),
            eq(employees.empOuId, ou.ouId)
          )
        ),
      tx
        .select({ sclExternalId: scimDirectoryLinks.sclExternalId })
        .from(scimDirectoryLinks)
        .where(
          and(
            eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
            eq(scimDirectoryLinks.sclResourceType, "GROUP"),
            eq(scimDirectoryLinks.sclOuId, ou.ouId)
          )
        )
        .limit(1),
    ]);

    return serializeScimGroup(
      {
        ouId: ou.ouId,
        externalId: link?.sclExternalId ?? null,
        displayName: ou.ouName,
        materializedPath: ou.ouMaterializedPath,
        members: empRows
          .filter((e) => e.empLifecycleStatus !== "TERMINATED")
          .map((e) => ({ empId: e.empId, display: e.empLegalFullName })),
        createdAt: ou.ouCreatedAt,
        updatedAt: ou.ouUpdatedAt,
      },
      scimCtx.scimBaseUrl
    );
  });
}

export async function createScimGroup(
  scimCtx: AuthenticatedScimContext,
  rawBody: unknown
): Promise<Record<string, unknown>> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new ScimProtocolError(400, "SCIM Group body must be a JSON object.");
  }
  const body = rawBody as Record<string, unknown>;
  const displayName =
    typeof body.displayName === "string" ? body.displayName.trim() : "";
  if (displayName.length < 2 || displayName.length > 64) {
    throw new ScimProtocolError(
      400,
      "SCIM Group displayName must be between 2 and 64 characters.",
      "invalidValue"
    );
  }
  const externalId =
    typeof body.externalId === "string" && body.externalId.trim().length > 0
      ? body.externalId.trim().slice(0, 256)
      : `scim-grp-${randomUUID().slice(0, 12)}`;

  const memberIds = Array.isArray(body.members)
    ? body.members
        .map((m) =>
          m && typeof m === "object" && typeof (m as Record<string, unknown>).value === "string"
            ? ((m as Record<string, unknown>).value as string).trim()
            : null
        )
        .filter((v): v is string => Boolean(v))
    : [];

  return withTenantContext(scimCtx.orgId, async (tx) => {
    const [activeUnits, [entRow]] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(
          and(
            eq(orgUnits.ouOrgId, scimCtx.orgId),
            isNull(orgUnits.ouArchivedAt)
          )
        )
        .orderBy(asc(orgUnits.ouDepth), asc(orgUnits.ouMaterializedPath)),
      tx
        .select({ entMaxOrgUnits: organizationEntitlements.entMaxOrgUnits })
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, scimCtx.orgId))
        .limit(1),
    ]);

    const maxUnits = entRow?.entMaxOrgUnits ?? 10;
    if (activeUnits.length >= maxUnits) {
      throw new ScimProtocolError(
        409,
        `Active organization unit cap (${maxUnits}) reached.`,
        "tooMany"
      );
    }

    const rootOu = activeUnits.find((u) => u.ouIsRoot) ?? activeUnits[0];
    if (!rootOu) {
      throw new ScimProtocolError(500, "Tenant root organization unit missing.");
    }

    const treeEval = addChildOrgUnit(
      mapDbUnitsToSetupUnits(activeUnits),
      rootOu.ouId,
      displayName
    );
    if (!treeEval.ok) {
      throw new ScimProtocolError(422, treeEval.message, "invalidValue");
    }

    const [createdOu] = await tx
      .insert(orgUnits)
      .values({
        ouOrgId: scimCtx.orgId,
        ouParentOuId: rootOu.ouId,
        ouName: treeEval.affectedUnit.ou_name,
        ouSlug: treeEval.affectedUnit.ou_slug,
        ouMaterializedPath: treeEval.affectedUnit.ou_materialized_path,
        ouDepth: treeEval.affectedUnit.ou_depth,
        ouIsRoot: false,
        ouDefaultTimezone: rootOu.ouDefaultTimezone ?? "Asia/Manila",
      })
      .returning();

    await tx.insert(scimDirectoryLinks).values({
      sclOrgId: scimCtx.orgId,
      sclResourceType: "GROUP",
      sclExternalId: externalId,
      sclEmpId: null,
      sclOuId: createdOu.ouId,
    });

    const syncedMembers: Array<{ empId: string; display: string }> = [];
    for (const memberEmpId of memberIds) {
      const [emp] = await tx
        .update(employees)
        .set({ empOuId: createdOu.ouId, empUpdatedAt: new Date() })
        .where(
          and(
            eq(employees.empOrgId, scimCtx.orgId),
            eq(employees.empId, memberEmpId)
          )
        )
        .returning({
          empId: employees.empId,
          empLegalFullName: employees.empLegalFullName,
        });
      if (emp) {
        syncedMembers.push({ empId: emp.empId, display: emp.empLegalFullName });
      }
    }

    await writeAuditLog(tx, {
      orgId: scimCtx.orgId,
      actorUsrId: null,
      actorMemId: null,
      actorType: "SYSTEM",
      action: "SCIM_GROUP_PROVISIONED",
      entityTable: "org_units",
      entityId: createdOu.ouId,
      ouId: createdOu.ouId,
      outcome: "ALLOWED",
      requestMeta: scimCtx.requestMeta,
      afterJson: {
        scm_id: scimCtx.scmId,
        ou_name: createdOu.ouName,
        ou_materialized_path: createdOu.ouMaterializedPath,
        member_count: syncedMembers.length,
        summary: `SCIM (${scimCtx.scmName}) provisioned org unit "${createdOu.ouName}" with ${syncedMembers.length} member(s).`,
      },
    });

    return serializeScimGroup(
      {
        ouId: createdOu.ouId,
        externalId,
        displayName: createdOu.ouName,
        materializedPath: createdOu.ouMaterializedPath,
        members: syncedMembers,
        createdAt: createdOu.ouCreatedAt,
        updatedAt: createdOu.ouUpdatedAt,
      },
      scimCtx.scimBaseUrl
    );
  });
}

export async function patchScimGroup(
  scimCtx: AuthenticatedScimContext,
  ouId: string,
  rawBody: unknown
): Promise<Record<string, unknown>> {
  const ops = parseScimPatchOperations(rawBody);

  return withTenantContext(scimCtx.orgId, async (tx) => {
    const activeUnits = await tx
      .select()
      .from(orgUnits)
      .where(
        and(
          eq(orgUnits.ouOrgId, scimCtx.orgId),
          isNull(orgUnits.ouArchivedAt)
        )
      );
    const targetOu = activeUnits.find((u) => u.ouId === ouId);
    if (!targetOu) {
      throw new ScimProtocolError(404, `SCIM Group "${ouId}" not found.`);
    }

    const rootOu = activeUnits.find((u) => u.ouIsRoot) ?? targetOu;

    for (const op of ops) {
      const pathLower = (op.path ?? "").toLowerCase();

      if (pathLower === "displayname" && typeof op.value === "string") {
        const renameEval = renameOrgUnitInTree(
          mapDbUnitsToSetupUnits(activeUnits),
          targetOu.ouId,
          op.value
        );
        if (!renameEval.ok) {
          throw new ScimProtocolError(422, renameEval.message, "invalidValue");
        }
        const stagingToken = randomUUID().slice(0, 8);
        const oldById = new Map(activeUnits.map((u) => [u.ouId, u]));
        const changed = renameEval.units.filter((u) => {
          const prev = oldById.get(u.ou_id);
          return (
            prev &&
            (prev.ouName !== u.ou_name ||
              prev.ouSlug !== u.ou_slug ||
              prev.ouMaterializedPath !== u.ou_materialized_path)
          );
        });
        for (const u of changed) {
          await tx
            .update(orgUnits)
            .set({ ouMaterializedPath: `/__tmp_${stagingToken}/${u.ou_id}/` })
            .where(eq(orgUnits.ouId, u.ou_id));
        }
        for (const u of changed) {
          await tx
            .update(orgUnits)
            .set({
              ouName: u.ou_name,
              ouSlug: u.ou_slug,
              ouMaterializedPath: u.ou_materialized_path,
              ouDepth: u.ou_depth,
              ouUpdatedAt: new Date(),
            })
            .where(eq(orgUnits.ouId, u.ou_id));
        }
      }

      if (pathLower === "members" || pathLower.startsWith("members[")) {
        const values = Array.isArray(op.value)
          ? op.value
          : op.value
            ? [op.value]
            : [];
        const targetEmpIds = values
          .map((item) => {
            if (typeof item === "string") return item.trim();
            if (
              item &&
              typeof item === "object" &&
              typeof (item as Record<string, unknown>).value === "string"
            ) {
              return ((item as Record<string, unknown>).value as string).trim();
            }
            return null;
          })
          .filter((v): v is string => Boolean(v));

        if (op.op === "add" || op.op === "replace") {
          for (const empId of targetEmpIds) {
            await tx
              .update(employees)
              .set({ empOuId: targetOu.ouId, empUpdatedAt: new Date() })
              .where(
                and(
                  eq(employees.empOrgId, scimCtx.orgId),
                  eq(employees.empId, empId)
                )
              );
          }
        } else if (op.op === "remove") {
          const bracketMatch = /value\s+eq\s+"([^"]+)"/i.exec(op.path ?? "");
          const removeIds =
            targetEmpIds.length > 0
              ? targetEmpIds
              : bracketMatch
                ? [bracketMatch[1]]
                : [];
          for (const empId of removeIds) {
            if (rootOu.ouId !== targetOu.ouId) {
              await tx
                .update(employees)
                .set({ empOuId: rootOu.ouId, empUpdatedAt: new Date() })
                .where(
                  and(
                    eq(employees.empOrgId, scimCtx.orgId),
                    eq(employees.empId, empId),
                    eq(employees.empOuId, targetOu.ouId)
                  )
                );
            }
          }
        }
      }
    }

    await writeAuditLog(tx, {
      orgId: scimCtx.orgId,
      actorUsrId: null,
      actorMemId: null,
      actorType: "SYSTEM",
      action: "SCIM_GROUP_UPDATED",
      entityTable: "org_units",
      entityId: targetOu.ouId,
      ouId: targetOu.ouId,
      outcome: "ALLOWED",
      requestMeta: scimCtx.requestMeta,
      afterJson: {
        scm_id: scimCtx.scmId,
        summary: `SCIM (${scimCtx.scmName}) updated org unit "${targetOu.ouName}".`,
      },
    });

    const [updatedOu] = await tx
      .select()
      .from(orgUnits)
      .where(eq(orgUnits.ouId, targetOu.ouId))
      .limit(1);
    const [empRows, [link]] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empLegalFullName: employees.empLegalFullName,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, scimCtx.orgId),
            eq(employees.empOuId, targetOu.ouId)
          )
        ),
      tx
        .select({ sclExternalId: scimDirectoryLinks.sclExternalId })
        .from(scimDirectoryLinks)
        .where(
          and(
            eq(scimDirectoryLinks.sclOrgId, scimCtx.orgId),
            eq(scimDirectoryLinks.sclResourceType, "GROUP"),
            eq(scimDirectoryLinks.sclOuId, targetOu.ouId)
          )
        )
        .limit(1),
    ]);

    return serializeScimGroup(
      {
        ouId: updatedOu.ouId,
        externalId: link?.sclExternalId ?? null,
        displayName: updatedOu.ouName,
        materializedPath: updatedOu.ouMaterializedPath,
        members: empRows
          .filter((e) => e.empLifecycleStatus !== "TERMINATED")
          .map((e) => ({ empId: e.empId, display: e.empLegalFullName })),
        createdAt: updatedOu.ouCreatedAt,
        updatedAt: updatedOu.ouUpdatedAt,
      },
      scimCtx.scimBaseUrl
    );
  });
}
