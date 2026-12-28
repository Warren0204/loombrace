import { randomUUID } from "node:crypto";
import { hashPassword, symmetricEncrypt } from "better-auth/crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { closeDb, db, getSqlClient } from "@/db";
import { accounts, sessions, twoFactors, users } from "@/db/schema/01-auth";
import {
  organizationDomains,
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
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { auth } from "@/lib/auth";

export const TEST_PASSPHRASE = "loombrace sec test pass";

const SELF_SERVICE_CAPS = [
  "self.workspace.view",
  "self.attendance.punch",
  "self.presence.view_ou",
  "self.dtr.request_correction",
  "self.vault.view_own",
  "self.probation.acknowledge",
  "self.leave.manage",
  "self.payslips.view",
  "self.performance.manage",
];

const OWNER_CAPS = [
  "dashboard.overview.view",
  "org.units.manage",
  "governance.groups.manage",
  "governance.owners.manage",
  "governance.scopes.delegate",
  "roster.staff.manage",
  "roster.csv.import",
  "offboarding.revoke.execute",
  "operations.floor.view",
  "operations.policy.manage",
  "team.floor.view",
  "attendance.shifts.schedule",
  "attendance.breaks.monitor",
  "attendance.dtr.resolve_reports",
  "attendance.shortened_meal.authorize",
  "leave.policies.manage",
  "leave.balances.adjust",
  "leave.requests.approve",
  "payroll.runs.manage",
  "payroll.compensation.manage",
  "performance.cycles.manage",
  "performance.calibrate.manage",
  "performance.reviews.manage_reports",
  "onboarding.desk.manage",
  "onboarding.readiness.view_reports",
  "probation.recommendation.submit",
  "probation.outcome.finalize",
  "probation.oversight.view",
  "probation.templates.manage",
  "probation.outcome.commit",
  "compliance.audit.view",
  "compliance.incidents.manage",
  "compliance.asir.export",
  "compliance.ai_governance.manage",
  "vault.documents.verify",
  "vault.health_peme.read",
  "vault.retention.manage",
  "vault.disposal.execute",
  "vault.enf.archive",
  "vault.dole_packet.export",
  ...SELF_SERVICE_CAPS,
];

const GLOBAL_ADMIN_CAPS = OWNER_CAPS.filter(
  (cap) =>
    cap !== "governance.owners.manage" &&
    cap !== "compliance.ai_governance.manage"
);

const SCOPED_HRBP_CAPS = [
  "roster.staff.manage",
  "roster.csv.import",
  "offboarding.revoke.execute",
  "operations.floor.view",
  "team.floor.view",
  "attendance.shifts.schedule",
  "attendance.breaks.monitor",
  "attendance.dtr.resolve_reports",
  "attendance.shortened_meal.authorize",
  "leave.balances.adjust",
  "leave.requests.approve",
  "payroll.compensation.manage",
  "performance.calibrate.manage",
  "performance.reviews.manage_reports",
  "onboarding.desk.manage",
  "onboarding.readiness.view_reports",
  "probation.recommendation.submit",
  "probation.outcome.finalize",
  "probation.oversight.view",
  "probation.outcome.commit",
  "vault.documents.verify",
  "vault.health_peme.read",
  "vault.retention.manage",
  "vault.disposal.execute",
  "vault.enf.archive",
  "vault.dole_packet.export",
  ...SELF_SERVICE_CAPS,
];

const MANAGER_CAPS = [
  "team.floor.view",
  "attendance.shifts.schedule",
  "attendance.breaks.monitor",
  "attendance.dtr.resolve_reports",
  "leave.requests.approve",
  "onboarding.readiness.view_reports",
  "probation.recommendation.submit",
  "performance.reviews.manage_reports",
  ...SELF_SERVICE_CAPS,
];

export interface ProvisionedUserSession {
  readonly userId: string;
  readonly email: string;
  readonly memId: string | null;
  readonly empId: string | null;
  readonly sessionId: string;
  readonly sessionToken: string;
  readonly cookieHeader: string;
  readonly totpRawSecret: string | null;
}

export interface SecurityTestFixture {
  readonly runTag: string;
  readonly createdOrgIds: string[];
  readonly createdUserIds: string[];
  readonly tenantA: {
    readonly orgId: string;
    readonly slug: string;
    readonly hqOuId: string;
    readonly opsOuId: string;
    readonly finOuId: string;
    readonly ownerGrpId: string;
    readonly adminGrpId: string;
    readonly scopedHrbpGrpId: string;
    readonly managerGrpId: string;
    readonly employeeGrpId: string;
    readonly orgOwner: ProvisionedUserSession;
    readonly globalAdmin: ProvisionedUserSession;
    readonly unMfaAdmin: ProvisionedUserSession;
    readonly scopedHrbp: ProvisionedUserSession;
    readonly peopleManager: ProvisionedUserSession;
    readonly directReportEmp: ProvisionedUserSession;
    readonly sameOuPeerEmp: ProvisionedUserSession;
    readonly financeEmp: ProvisionedUserSession;
    readonly preBoardingUser: ProvisionedUserSession;
    readonly opsPemeDocId: string;
    readonly finPemeDocId: string;
  };
  readonly tenantB: {
    readonly orgId: string;
    readonly slug: string;
    readonly hqOuId: string;
    readonly ownerGrpId: string;
    readonly employeeGrpId: string;
    readonly soleOwner: ProvisionedUserSession;
    readonly targetEmpId: string;
    readonly targetDocId: string;
  };
  readonly platformSuperadmin: ProvisionedUserSession;
}

function getAuthSecretForTests(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (
    !secret ||
    secret.startsWith("change_me_") ||
    Buffer.byteLength(secret, "utf8") < 32
  ) {
    throw new Error(
      "BETTER_AUTH_SECRET (>= 32 bytes) must be set in .env.local or CI env to run tests/security."
    );
  }
  return secret;
}

export function extractCookieHeaderFromResponse(response: Response): string {
  const setCookies = response.headers.getSetCookie();
  return setCookies
    .map((entry) => entry.split(";")[0]?.trim() ?? "")
    .filter(Boolean)
    .join("; ");
}

export function extractPgError(error: unknown): {
  readonly code: string | undefined;
  readonly message: string;
} {
  if (error && typeof error === "object") {
    const rec = error as {
      code?: unknown;
      message?: unknown;
      cause?: { code?: unknown; message?: unknown };
    };
    const causeCode =
      typeof rec.cause?.code === "string" ? rec.cause.code : undefined;
    const directCode = typeof rec.code === "string" ? rec.code : undefined;
    const causeMsg =
      typeof rec.cause?.message === "string" ? rec.cause.message : "";
    const directMsg = typeof rec.message === "string" ? rec.message : "";
    return {
      code: causeCode ?? directCode,
      message: `${directMsg} ${causeMsg}`.trim(),
    };
  }
  return { code: undefined, message: String(error ?? "") };
}

async function createUserAndSignedSession(params: {
  readonly email: string;
  readonly name: string;
  readonly passwordHash: string;
  readonly isSuperadmin?: boolean;
  readonly enrollTotp?: boolean;
  readonly promoteAal2?: boolean;
  readonly totpRawSecret?: string | null;
  readonly createdUserIds: string[];
}): Promise<{
  readonly userId: string;
  readonly sessionId: string;
  readonly sessionToken: string;
  readonly cookieHeader: string;
  readonly totpRawSecret: string | null;
}> {
  const userId = randomUUID();
  params.createdUserIds.push(userId);

  // Start with twoFactorEnabled=false so Better Auth's signInEmail directly issues
  // a signed session cookie; then enroll two_factors + promote AAL2 as requested.
  await db.insert(users).values({
    id: userId,
    email: params.email,
    emailVerified: true,
    name: params.name,
    twoFactorEnabled: false,
    usrIsPlatformSuperadmin: params.isSuperadmin ?? false,
  });

  await db.insert(accounts).values({
    id: randomUUID(),
    userId,
    accountId: userId,
    providerId: "credential",
    password: params.passwordHash,
  });

  const signInResponse = await auth.api.signInEmail({
    body: {
      email: params.email,
      password: TEST_PASSPHRASE,
    },
    asResponse: true,
  });

  if (!signInResponse.ok) {
    throw new Error(
      `Failed to issue Better Auth session for ${params.email} (HTTP ${signInResponse.status}).`
    );
  }

  const cookieHeader = extractCookieHeaderFromResponse(signInResponse);
  const [sessionRow] = await db
    .select({ id: sessions.id, token: sessions.token })
    .from(sessions)
    .where(eq(sessions.userId, userId))
    .limit(1);

  if (!sessionRow) {
    throw new Error(`No sessions row found after signInEmail for ${params.email}.`);
  }

  const rawSecret = params.enrollTotp
    ? (params.totpRawSecret ?? `loombrace-sec-totp-${userId.slice(0, 8)}`)
    : null;

  if (params.enrollTotp && rawSecret) {
    const authSecret = getAuthSecretForTests();
    const encryptedSecret = await symmetricEncrypt({
      key: authSecret,
      data: rawSecret,
    });
    const encryptedBackupCodes = await symmetricEncrypt({
      key: authSecret,
      data: JSON.stringify(["SEC01-AAA01", "SEC01-BBB02"]),
    });

    await db.insert(twoFactors).values({
      id: randomUUID(),
      userId,
      secret: encryptedSecret,
      backupCodes: encryptedBackupCodes,
      verified: true,
      failedVerificationCount: 0,
      lockedUntil: null,
      tfaLastUsedStep: null,
    });

    await db
      .update(users)
      .set({ twoFactorEnabled: true })
      .where(eq(users.id, userId));
  }

  if (params.promoteAal2) {
    await db
      .update(sessions)
      .set({ sesAalLevel: "AAL2" })
      .where(eq(sessions.id, sessionRow.id));
  }

  return {
    userId,
    sessionId: sessionRow.id,
    sessionToken: sessionRow.token,
    cookieHeader,
    totpRawSecret: rawSecret,
  };
}

/**
 * Provisions two isolated multi-tenant test organizations (`tenantA` & `tenantB`)
 * with unique random UUIDs and real Better Auth sessions. Leaves seeded
 * `CebuWave Operations Inc.` completely untouched.
 */
export async function setupSecurityTestFixture(): Promise<SecurityTestFixture> {
  const runTag = randomUUID().slice(0, 8);
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  const passwordHash = await hashPassword(TEST_PASSPHRASE);

  const tenantAOrgId = randomUUID();
  const tenantBOrgId = randomUUID();
  createdOrgIds.push(tenantAOrgId, tenantBOrgId);

  const tenantASlug = `sec-a-${runTag}`;
  const tenantBSlug = `sec-b-${runTag}`;

  // 1. Provision Global Better Auth Users + Real Signed Sessions
  const [
    ownerASess,
    globalAdminASess,
    unMfaAdminASess,
    scopedHrbpASess,
    managerASess,
    directReportASess,
    sameOuPeerASess,
    financeEmpASess,
    preBoardingASess,
    soleOwnerBSess,
    superadminSess,
  ] = await Promise.all([
    createUserAndSignedSession({
      email: `owner.${runTag}@sec-a.example`,
      name: "Test Owner A",
      passwordHash,
      enrollTotp: true,
      promoteAal2: true,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `admin.${runTag}@sec-a.example`,
      name: "Test Global Admin A",
      passwordHash,
      enrollTotp: true,
      promoteAal2: true,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `unmfa.admin.${runTag}@sec-a.example`,
      name: "Test UnMFA Admin A",
      passwordHash,
      enrollTotp: true,
      promoteAal2: false,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `hrbp.${runTag}@sec-a.example`,
      name: "Test Scoped HRBP A",
      passwordHash,
      enrollTotp: true,
      promoteAal2: true,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `manager.${runTag}@sec-a.example`,
      name: "Test Manager A",
      passwordHash,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `report.${runTag}@sec-a.example`,
      name: "Test Direct Report A",
      passwordHash,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `peer.${runTag}@sec-a.example`,
      name: "Test Same-OU Peer A",
      passwordHash,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `finance.${runTag}@sec-a.example`,
      name: "Test Finance Staff A",
      passwordHash,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `preboarding.${runTag}@personal-mail.example`,
      name: "Test Pre-Boarding Candidate A",
      passwordHash,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `owner.${runTag}@sec-b.example`,
      name: "Test Sole Owner B",
      passwordHash,
      enrollTotp: true,
      promoteAal2: true,
      createdUserIds,
    }),
    createUserAndSignedSession({
      email: `superadmin.${runTag}@loombrace-sec.example`,
      name: "Test Platform Superadmin",
      passwordHash,
      isSuperadmin: true,
      enrollTotp: true,
      promoteAal2: true,
      createdUserIds,
    }),
  ]);

  // 2. Provision Tenant A inside RLS-aware transaction
  const aHqOuId = randomUUID();
  const aOpsOuId = randomUUID();
  const aFinOuId = randomUUID();
  const aOwnerGrpId = randomUUID();
  const aAdminGrpId = randomUUID();
  const aScopedHrbpGrpId = randomUUID();
  const aManagerGrpId = randomUUID();
  const aEmployeeGrpId = randomUUID();

  const aOwnerMemId = randomUUID();
  const aGlobalAdminMemId = randomUUID();
  const aUnMfaAdminMemId = randomUUID();
  const aScopedHrbpMemId = randomUUID();
  const aManagerMemId = randomUUID();
  const aDirectReportMemId = randomUUID();
  const aSameOuPeerMemId = randomUUID();
  const aFinanceMemId = randomUUID();
  const aPreBoardingMemId = randomUUID();

  const aOwnerEmpId = randomUUID();
  const aGlobalAdminEmpId = randomUUID();
  const aUnMfaAdminEmpId = randomUUID();
  const aScopedHrbpEmpId = randomUUID();
  const aManagerEmpId = randomUUID();
  const aDirectReportEmpId = randomUUID();
  const aSameOuPeerEmpId = randomUUID();
  const aFinanceEmpId = randomUUID();
  const aPreBoardingEmpId = randomUUID();

  const opsPemeDocId = randomUUID();
  const finPemeDocId = randomUUID();

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);

    await tx.insert(organizations).values({
      orgId: tenantAOrgId,
      orgSlug: tenantASlug,
      orgName: `Sec Test Tenant A (${runTag})`,
      orgJurisdiction: "PH",
      orgDefaultTimezone: "Asia/Manila",
      orgEmailPolicy: "CORPORATE_DOMAIN_ONLY",
      orgIsSandbox: false,
      orgSetupCompletedAt: new Date(),
      orgDpoContactEmail: `admin.${runTag}@sec-a.example`,
    });

    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'off', true)`);
    await tx.execute(
      sql`SELECT set_config('app.organization_id', ${tenantAOrgId}, true)`
    );

    await tx.insert(organizationDomains).values({
      dmnId: randomUUID(),
      dmnOrgId: tenantAOrgId,
      dmnHostname: `sec-a-${runTag}.example`,
      dmnIsVerified: true,
      dmnVerificationToken: `loombrace-sec-verify-${runTag}`,
      dmnVerificationExpiresAt: new Date(Date.now() + 86_400_000),
      dmnVerifiedAt: new Date(),
    });

    await tx.insert(organizationEntitlements).values({
      entId: randomUUID(),
      entOrgId: tenantAOrgId,
      entStatus: "SUBSCRIBED_ACTIVE",
      entMaxActiveEmployees: 50,
      entMaxOrgUnits: 15,
      entMaxStorageBytes: 10_737_418_240,
      entMaxFileBytes: 5_242_880,
      entMaxOutboundEmails: 500,
      entCanUseWebhooks: true,
      entCanUseCustomGroups: true,
      entCanUseCorporateDomainLock: true,
      entCanUseBulkCsv: true,
    });

    await tx.insert(orgUnits).values([
      {
        ouId: aHqOuId,
        ouOrgId: tenantAOrgId,
        ouParentOuId: null,
        ouName: "Headquarters",
        ouSlug: "hq",
        ouMaterializedPath: "/hq/",
        ouDepth: 0,
        ouIsRoot: true,
      },
      {
        ouId: aOpsOuId,
        ouOrgId: tenantAOrgId,
        ouParentOuId: aHqOuId,
        ouName: "Operations Division",
        ouSlug: "operations",
        ouMaterializedPath: "/hq/operations/",
        ouDepth: 1,
        ouIsRoot: false,
      },
      {
        ouId: aFinOuId,
        ouOrgId: tenantAOrgId,
        ouParentOuId: aHqOuId,
        ouName: "Finance & Payroll",
        ouSlug: "finance",
        ouMaterializedPath: "/hq/finance/",
        ouDepth: 1,
        ouIsRoot: false,
      },
    ]);

    await tx.insert(permissionGroups).values([
      {
        grpId: aOwnerGrpId,
        grpOrgId: tenantAOrgId,
        grpCode: "ORG_OWNER",
        grpName: "Organization Owner",
        grpPrivilegeRank: 100,
        grpIsSystem: true,
        grpCapabilitiesJson: OWNER_CAPS,
      },
      {
        grpId: aAdminGrpId,
        grpOrgId: tenantAOrgId,
        grpCode: "PEOPLE_ADMIN",
        grpName: "Global People Admin",
        grpPrivilegeRank: 80,
        grpIsSystem: true,
        grpCapabilitiesJson: GLOBAL_ADMIN_CAPS,
      },
      {
        grpId: aScopedHrbpGrpId,
        grpOrgId: tenantAOrgId,
        grpCode: "PEOPLE_ADMIN_SCOPED",
        grpName: "Scoped People Admin (HRBP)",
        grpPrivilegeRank: 70,
        grpIsSystem: true,
        grpCapabilitiesJson: SCOPED_HRBP_CAPS,
      },
      {
        grpId: aManagerGrpId,
        grpOrgId: tenantAOrgId,
        grpCode: "PEOPLE_MANAGER",
        grpName: "People Manager",
        grpPrivilegeRank: 50,
        grpIsSystem: true,
        grpCapabilitiesJson: MANAGER_CAPS,
      },
      {
        grpId: aEmployeeGrpId,
        grpOrgId: tenantAOrgId,
        grpCode: "EMPLOYEE",
        grpName: "Active Employee",
        grpPrivilegeRank: 20,
        grpIsSystem: true,
        grpCapabilitiesJson: SELF_SERVICE_CAPS,
      },
    ]);

    await tx.insert(organizationMemberships).values([
      {
        memId: aOwnerMemId,
        memOrgId: tenantAOrgId,
        memUsrId: ownerASess.userId,
        memBaseAccessLevel: "ORG_OWNER",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aOwnerGrpId,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aGlobalAdminMemId,
        memOrgId: tenantAOrgId,
        memUsrId: globalAdminASess.userId,
        memBaseAccessLevel: "PEOPLE_ADMIN",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aAdminGrpId,
        memIsDpo: true,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aUnMfaAdminMemId,
        memOrgId: tenantAOrgId,
        memUsrId: unMfaAdminASess.userId,
        memBaseAccessLevel: "PEOPLE_ADMIN",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aAdminGrpId,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aScopedHrbpMemId,
        memOrgId: tenantAOrgId,
        memUsrId: scopedHrbpASess.userId,
        memBaseAccessLevel: "PEOPLE_ADMIN",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aScopedHrbpGrpId,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aManagerMemId,
        memOrgId: tenantAOrgId,
        memUsrId: managerASess.userId,
        memBaseAccessLevel: "PEOPLE_MANAGER",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aManagerGrpId,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aDirectReportMemId,
        memOrgId: tenantAOrgId,
        memUsrId: directReportASess.userId,
        memBaseAccessLevel: "EMPLOYEE",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aEmployeeGrpId,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aSameOuPeerMemId,
        memOrgId: tenantAOrgId,
        memUsrId: sameOuPeerASess.userId,
        memBaseAccessLevel: "EMPLOYEE",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aEmployeeGrpId,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aFinanceMemId,
        memOrgId: tenantAOrgId,
        memUsrId: financeEmpASess.userId,
        memBaseAccessLevel: "EMPLOYEE",
        memStatus: "ACTIVE",
        memPrimaryGrpId: aEmployeeGrpId,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
      {
        memId: aPreBoardingMemId,
        memOrgId: tenantAOrgId,
        memUsrId: preBoardingASess.userId,
        memBaseAccessLevel: "PRE_BOARDING",
        memStatus: "ACTIVE",
        memPrimaryGrpId: null,
        memIsDpo: false,
        memIdleTimeoutMins: 60,
      },
    ]);

    await tx.insert(membershipGroupScopes).values([
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aOwnerMemId,
        mgsGrpId: aOwnerGrpId,
        mgsScopeType: "ALL",
        mgsOuId: null,
        mgsIncludeChildren: true,
      },
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aGlobalAdminMemId,
        mgsGrpId: aAdminGrpId,
        mgsScopeType: "ALL",
        mgsOuId: null,
        mgsIncludeChildren: true,
      },
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aUnMfaAdminMemId,
        mgsGrpId: aAdminGrpId,
        mgsScopeType: "ALL",
        mgsOuId: null,
        mgsIncludeChildren: true,
      },
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aScopedHrbpMemId,
        mgsGrpId: aScopedHrbpGrpId,
        mgsScopeType: "ASSIGNED_OU",
        mgsOuId: aOpsOuId,
        mgsIncludeChildren: true,
      },
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aManagerMemId,
        mgsGrpId: aManagerGrpId,
        mgsScopeType: "DIRECT_AND_INDIRECT",
        mgsOuId: aOpsOuId,
        mgsIncludeChildren: false,
      },
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aDirectReportMemId,
        mgsGrpId: aEmployeeGrpId,
        mgsScopeType: "SELF",
        mgsOuId: aOpsOuId,
        mgsIncludeChildren: false,
      },
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aSameOuPeerMemId,
        mgsGrpId: aEmployeeGrpId,
        mgsScopeType: "SELF",
        mgsOuId: aOpsOuId,
        mgsIncludeChildren: false,
      },
      {
        mgsId: randomUUID(),
        mgsOrgId: tenantAOrgId,
        mgsMemId: aFinanceMemId,
        mgsGrpId: aEmployeeGrpId,
        mgsScopeType: "SELF",
        mgsOuId: aFinOuId,
        mgsIncludeChildren: false,
      },
    ]);

    await tx.insert(employees).values([
      {
        empId: aOwnerEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aOwnerMemId,
        empOuId: aFinOuId,
        empReportsToEmpId: null,
        empCode: "SECA-001",
        empLegalFullName: "Test Owner A",
        empJobTitle: "Chief Executive Officer",
        empWorkEmail: `owner.${runTag}@sec-a.example`,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: false,
      },
      {
        empId: aGlobalAdminEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aGlobalAdminMemId,
        empOuId: aHqOuId,
        empReportsToEmpId: aOwnerEmpId,
        empCode: "SECA-002",
        empLegalFullName: "Test Global Admin A",
        empJobTitle: "Head of People",
        empWorkEmail: `admin.${runTag}@sec-a.example`,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      },
      {
        empId: aUnMfaAdminEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aUnMfaAdminMemId,
        empOuId: aHqOuId,
        empReportsToEmpId: aOwnerEmpId,
        empCode: "SECA-003",
        empLegalFullName: "Test UnMFA Admin A",
        empJobTitle: "People Operations Specialist",
        empWorkEmail: `unmfa.admin.${runTag}@sec-a.example`,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      },
      {
        empId: aScopedHrbpEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aScopedHrbpMemId,
        empOuId: aOpsOuId,
        empReportsToEmpId: aGlobalAdminEmpId,
        empCode: "SECA-004",
        empLegalFullName: "Test Scoped HRBP A",
        empJobTitle: "Operations HRBP",
        empWorkEmail: `hrbp.${runTag}@sec-a.example`,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      },
      {
        empId: aManagerEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aManagerMemId,
        empOuId: aOpsOuId,
        empReportsToEmpId: aOwnerEmpId,
        empCode: "SECA-005",
        empLegalFullName: "Test Manager A",
        empJobTitle: "Operations Lead",
        empWorkEmail: `manager.${runTag}@sec-a.example`,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      },
      {
        empId: aDirectReportEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aDirectReportMemId,
        empOuId: aOpsOuId,
        empReportsToEmpId: aManagerEmpId,
        empCode: "SECA-006",
        empLegalFullName: "Test Direct Report A",
        empJobTitle: "Support Associate",
        empWorkEmail: `report.${runTag}@sec-a.example`,
        empEmploymentType: "PROBATIONARY",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      },
      {
        empId: aSameOuPeerEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aSameOuPeerMemId,
        empOuId: aOpsOuId,
        empReportsToEmpId: aOwnerEmpId,
        empCode: "SECA-007",
        empLegalFullName: "Test Same-OU Peer A",
        empJobTitle: "Operations Analyst",
        empWorkEmail: `peer.${runTag}@sec-a.example`,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      },
      {
        empId: aFinanceEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aFinanceMemId,
        empOuId: aFinOuId,
        empReportsToEmpId: aOwnerEmpId,
        empCode: "SECA-008",
        empLegalFullName: "Test Finance Staff A",
        empJobTitle: "Payroll Analyst",
        empWorkEmail: `finance.${runTag}@sec-a.example`,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      },
      {
        empId: aPreBoardingEmpId,
        empOrgId: tenantAOrgId,
        empMemId: aPreBoardingMemId,
        empOuId: aOpsOuId,
        empReportsToEmpId: aManagerEmpId,
        empCode: "SECA-PRE-01",
        empLegalFullName: "Test Pre-Boarding Candidate A",
        empJobTitle: "Incoming Specialist",
        empPersonalEmail: `preboarding.${runTag}@personal-mail.example`,
        empEmploymentType: "PROBATIONARY",
        empLifecycleStatus: "PRE_BOARDING",
        empIsAttendanceTracked: false,
      },
    ]);

    await tx.insert(employeeDocuments).values([
      {
        docId: opsPemeDocId,
        docOrgId: tenantAOrgId,
        docEmpId: aDirectReportEmpId,
        docOuId: aOpsOuId,
        docTitle: "Pre-Employment Medical Examination (Ops)",
        docCategory: "HEALTH_PEME",
        docIsHealthSpi: true,
        docStatus: "VERIFIED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "LABOR_DOLE_3Y",
        docFileName: "ops-peme-certificate.pdf",
      },
      {
        docId: finPemeDocId,
        docOrgId: tenantAOrgId,
        docEmpId: aFinanceEmpId,
        docOuId: aFinOuId,
        docTitle: "Pre-Employment Medical Examination (Finance)",
        docCategory: "HEALTH_PEME",
        docIsHealthSpi: true,
        docStatus: "VERIFIED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "LABOR_DOLE_3Y",
        docFileName: "finance-peme-certificate.pdf",
      },
    ]);
  });

  // 3. Provision Tenant B (isolated cross-tenant target + single-owner continuity target)
  const bHqOuId = randomUUID();
  const bOwnerGrpId = randomUUID();
  const bEmployeeGrpId = randomUUID();
  const bSoleOwnerMemId = randomUUID();
  const bSoleOwnerEmpId = randomUUID();
  const bTargetDocId = randomUUID();

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);

    await tx.insert(organizations).values({
      orgId: tenantBOrgId,
      orgSlug: tenantBSlug,
      orgName: `Sec Test Tenant B (${runTag})`,
      orgJurisdiction: "PH",
      orgDefaultTimezone: "Asia/Manila",
      orgEmailPolicy: "CORPORATE_DOMAIN_ONLY",
      orgIsSandbox: false,
      orgSetupCompletedAt: new Date(),
      orgDpoContactEmail: `owner.${runTag}@sec-b.example`,
    });

    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'off', true)`);
    await tx.execute(
      sql`SELECT set_config('app.organization_id', ${tenantBOrgId}, true)`
    );

    await tx.insert(organizationEntitlements).values({
      entId: randomUUID(),
      entOrgId: tenantBOrgId,
      entStatus: "TRIAL_ACTIVE",
      entMaxActiveEmployees: 15,
      entMaxOrgUnits: 10,
      entMaxStorageBytes: 5_368_709_120,
      entMaxFileBytes: 5_242_880,
      entMaxOutboundEmails: 50,
    });

    await tx.insert(orgUnits).values({
      ouId: bHqOuId,
      ouOrgId: tenantBOrgId,
      ouParentOuId: null,
      ouName: "Tenant B HQ",
      ouSlug: "hq",
      ouMaterializedPath: "/hq/",
      ouDepth: 0,
      ouIsRoot: true,
    });

    await tx.insert(permissionGroups).values([
      {
        grpId: bOwnerGrpId,
        grpOrgId: tenantBOrgId,
        grpCode: "ORG_OWNER",
        grpName: "Organization Owner",
        grpPrivilegeRank: 100,
        grpIsSystem: true,
        grpCapabilitiesJson: OWNER_CAPS,
      },
      {
        grpId: bEmployeeGrpId,
        grpOrgId: tenantBOrgId,
        grpCode: "EMPLOYEE",
        grpName: "Active Employee",
        grpPrivilegeRank: 20,
        grpIsSystem: true,
        grpCapabilitiesJson: SELF_SERVICE_CAPS,
      },
    ]);

    await tx.insert(organizationMemberships).values({
      memId: bSoleOwnerMemId,
      memOrgId: tenantBOrgId,
      memUsrId: soleOwnerBSess.userId,
      memBaseAccessLevel: "ORG_OWNER",
      memStatus: "ACTIVE",
      memPrimaryGrpId: bOwnerGrpId,
      memIsDpo: true,
      memIdleTimeoutMins: 60,
    });

    await tx.insert(membershipGroupScopes).values({
      mgsId: randomUUID(),
      mgsOrgId: tenantBOrgId,
      mgsMemId: bSoleOwnerMemId,
      mgsGrpId: bOwnerGrpId,
      mgsScopeType: "ALL",
      mgsOuId: null,
      mgsIncludeChildren: true,
    });

    await tx.insert(employees).values({
      empId: bSoleOwnerEmpId,
      empOrgId: tenantBOrgId,
      empMemId: bSoleOwnerMemId,
      empOuId: bHqOuId,
      empReportsToEmpId: null,
      empCode: "SECB-001",
      empLegalFullName: "Test Sole Owner B",
      empJobTitle: "Managing Director",
      empWorkEmail: `owner.${runTag}@sec-b.example`,
      empEmploymentType: "REGULAR",
      empLifecycleStatus: "ACTIVE",
      empIsAttendanceTracked: false,
    });

    await tx.insert(employeeDocuments).values({
      docId: bTargetDocId,
      docOrgId: tenantBOrgId,
      docEmpId: bSoleOwnerEmpId,
      docOuId: bHqOuId,
      docTitle: "Tenant B Confidential Contract",
      docCategory: "CONTRACT_OFFER",
      docIsHealthSpi: false,
      docStatus: "VERIFIED",
      docAvScanStatus: "CLEAN",
      docRetentionClass: "CIVIL_CONTRACT_4Y",
      docFileName: "tenant-b-contract.pdf",
    });
  });

  // Bind active org IDs on tenant sessions so queries resolve immediately
  await db
    .update(sessions)
    .set({ sesActiveOrgId: tenantAOrgId })
    .where(
      inArray(sessions.id, [
        ownerASess.sessionId,
        globalAdminASess.sessionId,
        unMfaAdminASess.sessionId,
        scopedHrbpASess.sessionId,
        managerASess.sessionId,
        directReportASess.sessionId,
        sameOuPeerASess.sessionId,
        financeEmpASess.sessionId,
        preBoardingASess.sessionId,
      ])
    );

  await db
    .update(sessions)
    .set({ sesActiveOrgId: tenantBOrgId })
    .where(eq(sessions.id, soleOwnerBSess.sessionId));

  return {
    runTag,
    createdOrgIds,
    createdUserIds,
    tenantA: {
      orgId: tenantAOrgId,
      slug: tenantASlug,
      hqOuId: aHqOuId,
      opsOuId: aOpsOuId,
      finOuId: aFinOuId,
      ownerGrpId: aOwnerGrpId,
      adminGrpId: aAdminGrpId,
      scopedHrbpGrpId: aScopedHrbpGrpId,
      managerGrpId: aManagerGrpId,
      employeeGrpId: aEmployeeGrpId,
      orgOwner: {
        ...ownerASess,
        email: `owner.${runTag}@sec-a.example`,
        memId: aOwnerMemId,
        empId: aOwnerEmpId,
      },
      globalAdmin: {
        ...globalAdminASess,
        email: `admin.${runTag}@sec-a.example`,
        memId: aGlobalAdminMemId,
        empId: aGlobalAdminEmpId,
      },
      unMfaAdmin: {
        ...unMfaAdminASess,
        email: `unmfa.admin.${runTag}@sec-a.example`,
        memId: aUnMfaAdminMemId,
        empId: aUnMfaAdminEmpId,
      },
      scopedHrbp: {
        ...scopedHrbpASess,
        email: `hrbp.${runTag}@sec-a.example`,
        memId: aScopedHrbpMemId,
        empId: aScopedHrbpEmpId,
      },
      peopleManager: {
        ...managerASess,
        email: `manager.${runTag}@sec-a.example`,
        memId: aManagerMemId,
        empId: aManagerEmpId,
      },
      directReportEmp: {
        ...directReportASess,
        email: `report.${runTag}@sec-a.example`,
        memId: aDirectReportMemId,
        empId: aDirectReportEmpId,
      },
      sameOuPeerEmp: {
        ...sameOuPeerASess,
        email: `peer.${runTag}@sec-a.example`,
        memId: aSameOuPeerMemId,
        empId: aSameOuPeerEmpId,
      },
      financeEmp: {
        ...financeEmpASess,
        email: `finance.${runTag}@sec-a.example`,
        memId: aFinanceMemId,
        empId: aFinanceEmpId,
      },
      preBoardingUser: {
        ...preBoardingASess,
        email: `preboarding.${runTag}@personal-mail.example`,
        memId: aPreBoardingMemId,
        empId: aPreBoardingEmpId,
      },
      opsPemeDocId,
      finPemeDocId,
    },
    tenantB: {
      orgId: tenantBOrgId,
      slug: tenantBSlug,
      hqOuId: bHqOuId,
      ownerGrpId: bOwnerGrpId,
      employeeGrpId: bEmployeeGrpId,
      soleOwner: {
        ...soleOwnerBSess,
        email: `owner.${runTag}@sec-b.example`,
        memId: bSoleOwnerMemId,
        empId: bSoleOwnerEmpId,
      },
      targetEmpId: bSoleOwnerEmpId,
      targetDocId: bTargetDocId,
    },
    platformSuperadmin: {
      ...superadminSess,
      email: `superadmin.${runTag}@loombrace-sec.example`,
      memId: null,
      empId: null,
    },
  };
}

export async function createExtraTestUserSession(
  fixture: SecurityTestFixture,
  params: {
    readonly email: string;
    readonly name: string;
    readonly isSuperadmin?: boolean;
    readonly enrollTotp?: boolean;
    readonly promoteAal2?: boolean;
  }
): Promise<ProvisionedUserSession> {
  const passwordHash = await hashPassword(TEST_PASSPHRASE);
  const created = await createUserAndSignedSession({
    email: params.email,
    name: params.name,
    passwordHash,
    isSuperadmin: params.isSuperadmin,
    enrollTotp: params.enrollTotp,
    promoteAal2: params.promoteAal2,
    createdUserIds: fixture.createdUserIds,
  });

  return {
    ...created,
    email: params.email,
    memId: null,
    empId: null,
  };
}

/**
 * Cleanly deletes all test tenants, test-scoped audit logs, and test users
 * strictly in leaf-to-root order inside one atomic transaction (respecting
 * `ON DELETE RESTRICT` FKs and `trg_protect_last_org_owner` cascade semantics),
 * leaving `trg_audit_logs_immutable` enabled (`tgenabled = 'O'`) and seeded
 * `CebuWave Operations Inc.` 100% untouched.
 */
export async function teardownSecurityTestFixture(
  fixture: SecurityTestFixture
): Promise<void> {
  const rawSql = getSqlClient();

  try {
    await rawSql.begin(async (tx) => {
      await tx`SELECT set_config('app.bypass_rls', 'on', true)`;

      // Test-owner-only atomic audit_logs cleanup scoped strictly to test org IDs
      // and test actor user IDs (covering platform-level aud_org_id IS NULL rows).
      // Never weakens trg_audit_logs_immutable in migrations; immediately re-enables
      // and verifies `tgenabled = 'O'` inside the same transaction.
      if (
        fixture.createdOrgIds.length > 0 ||
        fixture.createdUserIds.length > 0
      ) {
        await tx`ALTER TABLE public.audit_logs DISABLE TRIGGER trg_audit_logs_immutable`;
        await tx`ALTER TABLE public.leave_ledger_entries DISABLE TRIGGER trg_leave_ledger_immutable`;
        await tx`ALTER TABLE public.payroll_items DISABLE TRIGGER trg_payroll_items_finalized_immutable`;
        await tx`ALTER TABLE public.performance_reviews DISABLE TRIGGER trg_performance_reviews_locked_immutable`;
        await tx`ALTER TABLE public.offboarding_cases DISABLE TRIGGER trg_offboarding_cases_completed_immutable`;
        await tx`ALTER TABLE public.ai_pia_attestations DISABLE TRIGGER trg_ai_pia_attestations_immutable`;
        await tx`ALTER TABLE public.ai_document_prechecks DISABLE TRIGGER trg_ai_document_prechecks_guard`;
        await tx`ALTER TABLE public.ai_guardrail_explanations DISABLE TRIGGER trg_ai_guardrail_explanations_guard`;
        await tx`ALTER TABLE public.ai_anomaly_digests DISABLE TRIGGER trg_ai_anomaly_digests_guard`;
        await tx`ALTER TABLE public.ai_handbook_queries DISABLE TRIGGER trg_ai_handbook_queries_guard`;
        await tx`ALTER TABLE public.ai_handbook_chunks DISABLE TRIGGER trg_ai_handbook_chunks_immutable`;
        await tx`ALTER TABLE public.ai_handbook_documents DISABLE TRIGGER trg_ai_handbook_documents_guard`;
        if (fixture.createdOrgIds.length > 0) {
          await tx`DELETE FROM public.ai_handbook_queries WHERE ahq_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.ai_handbook_chunks WHERE ahc_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.ai_handbook_documents WHERE ahd_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.ai_anomaly_digests WHERE aid_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.ai_guardrail_explanations WHERE aie_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.ai_document_prechecks WHERE aip_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.ai_pia_attestations WHERE pia_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.scim_directory_links WHERE scl_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.scim_tokens WHERE scm_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.identity_providers WHERE idp_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.verifications WHERE ver_value = ANY(${fixture.createdOrgIds}::text[])`;
          await tx`DELETE FROM public.offboarding_clearances WHERE clr_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.offboarding_cases WHERE ofb_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.it_assets WHERE ast_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.performance_goals WHERE pgl_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.performance_reviews WHERE prv_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.performance_cycles WHERE pcy_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.payroll_adjustments WHERE pra_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.payroll_items WHERE pri_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.payroll_periods WHERE prp_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.employee_compensation WHERE cmp_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.leave_ledger_entries WHERE lvl_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
          await tx`DELETE FROM public.audit_logs WHERE aud_org_id = ANY(${fixture.createdOrgIds}::uuid[])`;
        }
        if (fixture.createdUserIds.length > 0) {
          await tx`DELETE FROM public.audit_logs WHERE aud_actor_usr_id = ANY(${fixture.createdUserIds}::uuid[])`;
        }
        await tx`ALTER TABLE public.ai_handbook_documents ENABLE TRIGGER trg_ai_handbook_documents_guard`;
        await tx`ALTER TABLE public.ai_handbook_chunks ENABLE TRIGGER trg_ai_handbook_chunks_immutable`;
        await tx`ALTER TABLE public.ai_handbook_queries ENABLE TRIGGER trg_ai_handbook_queries_guard`;
        await tx`ALTER TABLE public.ai_anomaly_digests ENABLE TRIGGER trg_ai_anomaly_digests_guard`;
        await tx`ALTER TABLE public.ai_guardrail_explanations ENABLE TRIGGER trg_ai_guardrail_explanations_guard`;
        await tx`ALTER TABLE public.ai_document_prechecks ENABLE TRIGGER trg_ai_document_prechecks_guard`;
        await tx`ALTER TABLE public.ai_pia_attestations ENABLE TRIGGER trg_ai_pia_attestations_immutable`;
        await tx`ALTER TABLE public.offboarding_cases ENABLE TRIGGER trg_offboarding_cases_completed_immutable`;
        await tx`ALTER TABLE public.performance_reviews ENABLE TRIGGER trg_performance_reviews_locked_immutable`;
        await tx`ALTER TABLE public.payroll_items ENABLE TRIGGER trg_payroll_items_finalized_immutable`;
        await tx`ALTER TABLE public.leave_ledger_entries ENABLE TRIGGER trg_leave_ledger_immutable`;
        await tx`ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_logs_immutable`;

        const triggerRowsInsideTx = await tx`
          SELECT tgname, tgenabled
          FROM pg_trigger
          WHERE tgname IN (
            'trg_audit_logs_immutable',
            'trg_leave_ledger_immutable',
            'trg_payroll_items_finalized_immutable',
            'trg_performance_reviews_locked_immutable',
            'trg_offboarding_cases_completed_immutable',
            'trg_idp_verified_domain_guard',
            'trg_scim_tokens_hash_immutable',
            'trg_ai_pia_attestations_immutable',
            'trg_ai_document_prechecks_guard',
            'trg_ai_guardrail_explanations_guard',
            'trg_ai_anomaly_digests_guard',
            'trg_ai_handbook_documents_guard',
            'trg_ai_handbook_chunks_immutable',
            'trg_ai_handbook_queries_guard',
            'trg_probation_criteria_lock',
            'trg_protect_last_org_owner'
          )
        `;
        const triggerMapInsideTx = new Map(
          triggerRowsInsideTx.map((row) => [row.tgname, row.tgenabled])
        );
        for (const tgName of [
          "trg_audit_logs_immutable",
          "trg_leave_ledger_immutable",
          "trg_payroll_items_finalized_immutable",
          "trg_performance_reviews_locked_immutable",
          "trg_offboarding_cases_completed_immutable",
          "trg_idp_verified_domain_guard",
          "trg_scim_tokens_hash_immutable",
          "trg_ai_pia_attestations_immutable",
          "trg_ai_document_prechecks_guard",
          "trg_ai_guardrail_explanations_guard",
          "trg_ai_anomaly_digests_guard",
          "trg_ai_handbook_documents_guard",
          "trg_ai_handbook_chunks_immutable",
          "trg_ai_handbook_queries_guard",
          "trg_probation_criteria_lock",
          "trg_protect_last_org_owner",
        ]) {
          if (triggerMapInsideTx.get(tgName) !== "O") {
            throw new Error(
              `Expected ${tgName} tgenabled='O' after teardown, got '${String(triggerMapInsideTx.get(tgName))}'.`
            );
          }
        }
      }

      for (const orgId of fixture.createdOrgIds) {
        await tx`DELETE FROM public.leave_requests WHERE lvr_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.leave_balances WHERE lvb_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.leave_policies WHERE lvp_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.employee_evaluations WHERE evl_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.probation_plans WHERE ppl_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.probation_templates WHERE prb_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.esign_envelopes WHERE esg_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.employee_documents WHERE doc_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.document_templates WHERE tpl_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.break_logs WHERE brk_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.attendance_logs WHERE att_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.shift_schedules WHERE shf_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.shift_policies WHERE pol_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.it_provisioning_tickets WHERE itp_org_id = ${orgId}::uuid`;
        await tx`UPDATE public.employees SET emp_reports_to_emp_id = NULL WHERE emp_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.employees WHERE emp_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.membership_group_scopes WHERE mgs_org_id = ${orgId}::uuid`;
        await tx`UPDATE public.org_units SET ou_parent_ou_id = NULL WHERE ou_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.org_units WHERE ou_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.subscriptions WHERE sub_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.outbox_jobs WHERE obx_org_id = ${orgId}::uuid`;
        await tx`DELETE FROM public.security_incidents WHERE inc_org_id = ${orgId}::uuid`;
        // Deleting parent organizations row first allows trg_protect_last_org_owner
        // to permit clean CASCADE teardown of organization_memberships.
        await tx`DELETE FROM public.organizations WHERE org_id = ${orgId}::uuid`;
      }

      if (fixture.createdUserIds.length > 0) {
        await tx`DELETE FROM public.users WHERE usr_id = ANY(${fixture.createdUserIds}::uuid[])`;
      }
    });

    // Post-commit verification: triggers enabled ('O'), 0 orphan test orgs, 0 orphan audit/ledger rows
    const postTriggers = await rawSql`
      SELECT tgname, tgenabled
      FROM pg_trigger
      WHERE tgname IN (
        'trg_audit_logs_immutable',
        'trg_leave_ledger_immutable',
        'trg_payroll_items_finalized_immutable',
        'trg_performance_reviews_locked_immutable',
        'trg_offboarding_cases_completed_immutable',
        'trg_idp_verified_domain_guard',
        'trg_scim_tokens_hash_immutable',
        'trg_ai_pia_attestations_immutable',
        'trg_ai_document_prechecks_guard',
        'trg_ai_guardrail_explanations_guard',
        'trg_ai_anomaly_digests_guard',
        'trg_ai_handbook_documents_guard',
        'trg_ai_handbook_chunks_immutable',
        'trg_ai_handbook_queries_guard',
        'trg_probation_criteria_lock',
        'trg_protect_last_org_owner'
      )
    `;
    const postTriggerMap = new Map(
      postTriggers.map((row) => [row.tgname, row.tgenabled])
    );
    for (const tgName of [
      "trg_audit_logs_immutable",
      "trg_leave_ledger_immutable",
      "trg_payroll_items_finalized_immutable",
      "trg_performance_reviews_locked_immutable",
      "trg_offboarding_cases_completed_immutable",
      "trg_idp_verified_domain_guard",
      "trg_scim_tokens_hash_immutable",
      "trg_ai_pia_attestations_immutable",
      "trg_ai_document_prechecks_guard",
      "trg_ai_guardrail_explanations_guard",
      "trg_ai_anomaly_digests_guard",
      "trg_ai_handbook_documents_guard",
      "trg_ai_handbook_chunks_immutable",
      "trg_ai_handbook_queries_guard",
      "trg_probation_criteria_lock",
      "trg_protect_last_org_owner",
    ]) {
      if (postTriggerMap.get(tgName) !== "O") {
        throw new Error(
          `Post-teardown check failed: ${tgName} tgenabled='${String(postTriggerMap.get(tgName))}' (expected 'O').`
        );
      }
    }

    if (fixture.createdOrgIds.length > 0) {
      const [orphanOrgs] = await rawSql`
        SELECT count(*)::int AS cnt
        FROM public.organizations
        WHERE org_id = ANY(${fixture.createdOrgIds}::uuid[])
      `;
      const [orphanAudits] = await rawSql`
        SELECT count(*)::int AS cnt
        FROM public.audit_logs
        WHERE aud_org_id = ANY(${fixture.createdOrgIds}::uuid[])
      `;
      const [orphanActorAudits] =
        fixture.createdUserIds.length > 0
          ? await rawSql`
              SELECT count(*)::int AS cnt
              FROM public.audit_logs
              WHERE aud_actor_usr_id = ANY(${fixture.createdUserIds}::uuid[])
            `
          : [{ cnt: 0 }];
      if (
        (orphanOrgs?.cnt ?? 0) !== 0 ||
        (orphanAudits?.cnt ?? 0) !== 0 ||
        (orphanActorAudits?.cnt ?? 0) !== 0
      ) {
        throw new Error(
          `Post-teardown leak detected: orphanOrgs=${orphanOrgs?.cnt}, orphanAudits=${orphanAudits?.cnt}, orphanActorAudits=${orphanActorAudits?.cnt}.`
        );
      }
    }
  } finally {
    await closeDb();
  }
}
