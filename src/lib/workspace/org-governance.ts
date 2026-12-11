/**
 * Pure deterministic Organization Governance & Roster domain guards.
 *
 * Reuses `src/lib/org-setup/org-unit-tree.ts` for tree integrity and
 * `src/lib/auth/password-policy.ts` for email syntax and shared-inbox screening
 * without duplicating either module's logic.
 *
 * Standards aligned:
 * - Decoupled AuthZ: never inspects `emp_job_title` for any permission decision.
 * - OWASP ASVS / Multi-Owner Continuity (`409_LAST_ORG_OWNER`),
 *   Privilege Ceiling (`403_PRIVILEGE_CEILING`),
 *   Anti-Self-Approval (`403_SELF_SCOPE_MUTATION`),
 *   OU Referential Integrity (`409_OU_HAS_ACTIVE_EMPLOYEES`),
 *   Reporting Acyclicity (`422_REPORTING_CYCLE`),
 *   and Transactional Bulk CSV Import.
 * - Zero DOM, storage, or side-effect dependencies.
 */

import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import type { OrgEmailPolicyMode } from "@/lib/fixtures/org-setup";
import {
  removeLeafOrgUnit,
  validateCorporateDomain,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";

export type EmployeeLifecycleStatus = "ACTIVE" | "SEPARATED";
export type MembershipStatus = "ACTIVE" | "TERMINATED";

export interface GovernanceMembershipLike {
  readonly mem_id: string;
  readonly mem_status: MembershipStatus;
  readonly mem_primary_grp_code: string;
  readonly mem_is_org_owner?: boolean;
}

export interface GovernanceEmployeeLike {
  readonly emp_id: string;
  readonly emp_code?: string;
  readonly emp_email?: string;
  readonly emp_ou_id?: string;
  readonly emp_reports_to_emp_id: string | null;
  readonly emp_lifecycle_status?: EmployeeLifecycleStatus;
}

export type OwnerRemovalGuardResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly remainingActiveOwners: number;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 404 | 409;
      readonly code: "404_MEMBERSHIP_NOT_FOUND" | "409_LAST_ORG_OWNER";
      readonly activeOwnerCount: number;
      readonly message: string;
    };

export interface ScopeAssignmentInput {
  readonly actorRank: number;
  readonly actorMemId: string;
  readonly targetMemId: string;
  readonly targetGroupRank: number;
}

export type ScopeAssignmentResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code:
        | "403_PRIVILEGE_CEILING"
        | "403_SELF_SCOPE_MUTATION"
        | "422_INVALID_GROUP_RANK";
      readonly message: string;
    };

export type ArchiveOrgUnitResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly activeEmployeeCount: 0;
      readonly archivedUnit: SetupOrgUnit;
      readonly remainingUnits: readonly SetupOrgUnit[];
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 404 | 409;
      readonly code:
        | "404_OU_NOT_FOUND"
        | "409_ROOT_OU_PROTECTED"
        | "409_OU_HAS_ACTIVE_CHILDREN"
        | "409_OU_HAS_ACTIVE_EMPLOYEES";
      readonly activeEmployeeCount: number;
      readonly message: string;
    };

export type ReportingCycleResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 422;
      readonly code:
        | "422_REPORTING_CYCLE"
        | "422_MANAGER_NOT_FOUND"
        | "422_MANAGER_INACTIVE";
      readonly cyclePath?: readonly string[];
      readonly message: string;
    };

export interface BulkCsvValidatedRow {
  readonly rowNumber: number;
  readonly employee_code: string;
  readonly legal_full_name: string;
  readonly job_title: string;
  readonly email: string;
  readonly ou_code: string;
  readonly resolved_ou_id: string;
  readonly resolved_ou_name: string;
  readonly reports_to_code: string | null;
}

export interface BulkCsvRowError {
  readonly rowNumber: number;
  readonly field: string;
  readonly code:
    | "CSV_EMPTY"
    | "CSV_MISSING_HEADER"
    | "CSV_MISSING_REQUIRED_FIELD"
    | "CSV_DUPLICATE_EMPLOYEE_CODE"
    | "CSV_DUPLICATE_EMAIL"
    | "CSV_INVALID_EMAIL_SYNTAX"
    | "CSV_SHARED_MAILBOX_BLOCKED"
    | "CSV_CORPORATE_DOMAIN_REQUIRED"
    | "CSV_UNKNOWN_ORG_UNIT"
    | "CSV_UNKNOWN_MANAGER"
    | "CSV_INACTIVE_MANAGER"
    | "422_REPORTING_CYCLE";
  readonly message: string;
}

export interface BulkCsvValidationContext {
  readonly units: readonly SetupOrgUnit[];
  readonly existingEmployees: readonly GovernanceEmployeeLike[];
  readonly emailPolicy: OrgEmailPolicyMode;
  readonly verifiedDomain: string;
}

export interface BulkCsvValidationResult {
  readonly ok: boolean;
  readonly totalRows: number;
  readonly validRows: readonly BulkCsvValidatedRow[];
  readonly previewRows: readonly BulkCsvValidatedRow[];
  readonly errors: readonly BulkCsvRowError[];
}

export const REQUIRED_BULK_CSV_HEADERS = [
  "employee_code",
  "legal_full_name",
  "job_title",
  "email",
  "ou_code",
  "reports_to_code",
] as const;

function isActiveOrgOwner(membership: GovernanceMembershipLike): boolean {
  return (
    membership.mem_status === "ACTIVE" &&
    (membership.mem_is_org_owner === true ||
      membership.mem_primary_grp_code === "ORG_OWNER")
  );
}

/**
 * Multi-Owner Continuity Guard (`409_LAST_ORG_OWNER`).
 * Prevents removing, demoting, or offboarding the sole active `ORG_OWNER`.
 */
export function canRemoveOrDemoteOwner(
  memberships: readonly GovernanceMembershipLike[],
  targetMemId: string
): OwnerRemovalGuardResult {
  const activeOwners = memberships.filter(isActiveOrgOwner);
  const target = memberships.find((member) => member.mem_id === targetMemId);

  if (!target) {
    return {
      ok: false,
      httpStatus: 404,
      code: "404_MEMBERSHIP_NOT_FOUND",
      activeOwnerCount: activeOwners.length,
      message: "Target organization membership could not be found.",
    };
  }

  const targetIsActiveOwner = isActiveOrgOwner(target);

  if (targetIsActiveOwner && activeOwners.length <= 1) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_LAST_ORG_OWNER",
      activeOwnerCount: activeOwners.length,
      message:
        "409 Conflict: Cannot remove, demote, or offboard the last active ORG_OWNER. Promote a backup co-owner first to preserve organization continuity.",
    };
  }

  const remainingActiveOwners = targetIsActiveOwner
    ? activeOwners.length - 1
    : activeOwners.length;

  return {
    ok: true,
    httpStatus: 200,
    remainingActiveOwners,
    message: targetIsActiveOwner
      ? `Owner change permitted. ${remainingActiveOwners} active ORG_OWNER ${remainingActiveOwners === 1 ? "remains" : "remain"}.`
      : "Target member is not an active ORG_OWNER; owner continuity is unaffected.",
  };
}

/**
 * Enforces Privilege Ceiling (`403_PRIVILEGE_CEILING`) and Anti-Self-Approval
 * (`403_SELF_SCOPE_MUTATION`) on delegated group scope assignments.
 */
export function validateScopeAssignment(
  input: ScopeAssignmentInput
): ScopeAssignmentResult {
  const { actorRank, actorMemId, targetMemId, targetGroupRank } = input;

  if (
    !Number.isFinite(targetGroupRank) ||
    targetGroupRank < 1 ||
    targetGroupRank > 100
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_GROUP_RANK",
      message: "Security group privilege rank must be between 1 and 100.",
    };
  }

  if (targetGroupRank > actorRank) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_PRIVILEGE_CEILING",
      message: `403 Forbidden: Privilege ceiling exceeded. Your active authority rank (${actorRank}) cannot assign a security group with higher rank (${targetGroupRank}).`,
    };
  }

  if (actorMemId === targetMemId) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_SCOPE_MUTATION",
      message:
        "403 Forbidden: Anti-Self-Approval policy blocks mutating your own delegated security scopes. Another authorized owner must grant or modify your scopes.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    message: "Delegated security scope assignment passed privilege and segregation checks.",
  };
}

/**
 * Checks whether an Organization Unit may be archived.
 * Reuses `removeLeafOrgUnit()` for root & child-unit integrity, then enforces
 * active employee referential integrity (`409_OU_HAS_ACTIVE_EMPLOYEES`).
 */
export function canArchiveOrgUnit(
  units: readonly SetupOrgUnit[],
  employees: readonly GovernanceEmployeeLike[],
  targetOuId: string
): ArchiveOrgUnitResult {
  const activeEmployeesInUnit = employees.filter(
    (emp) =>
      emp.emp_ou_id === targetOuId &&
      (emp.emp_lifecycle_status ?? "ACTIVE") === "ACTIVE"
  );
  const activeEmployeeCount = activeEmployeesInUnit.length;

  const treeResult = removeLeafOrgUnit(units, targetOuId);
  if (!treeResult.ok) {
    if (treeResult.code === "ROOT_DELETE_BLOCKED") {
      return {
        ok: false,
        httpStatus: 409,
        code: "409_ROOT_OU_PROTECTED",
        activeEmployeeCount,
        message: `409 Conflict: ${treeResult.message}`,
      };
    }

    if (treeResult.code === "PARENT_HAS_CHILDREN") {
      return {
        ok: false,
        httpStatus: 409,
        code: "409_OU_HAS_ACTIVE_CHILDREN",
        activeEmployeeCount,
        message: `409 Conflict: ${treeResult.message}`,
      };
    }

    return {
      ok: false,
      httpStatus: 404,
      code: "404_OU_NOT_FOUND",
      activeEmployeeCount: 0,
      message: treeResult.message,
    };
  }

  if (activeEmployeeCount > 0) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_OU_HAS_ACTIVE_EMPLOYEES",
      activeEmployeeCount,
      message: `409 Conflict: Cannot archive "${treeResult.affectedUnit.ou_name}" while ${activeEmployeeCount} active ${activeEmployeeCount === 1 ? "employee is" : "employees are"} assigned to this unit. Reassign active staff to another organization unit first.`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    activeEmployeeCount: 0,
    archivedUnit: treeResult.affectedUnit,
    remainingUnits: treeResult.units,
    message: `Archived organization unit "${treeResult.affectedUnit.ou_name}" (${treeResult.affectedUnit.ou_materialized_path}).`,
  };
}

/**
 * Checks whether assigning `proposedManagerEmpId` to `empId` introduces a
 * self-reporting loop or multi-hop reporting cycle (`A -> B -> C -> A`).
 */
export function detectReportingCycle(
  employees: readonly GovernanceEmployeeLike[],
  empId: string,
  proposedManagerEmpId: string | null
): ReportingCycleResult {
  if (proposedManagerEmpId === null || proposedManagerEmpId.trim() === "") {
    return {
      ok: true,
      httpStatus: 200,
      message: "Cleared reporting manager (top-level reporting position).",
    };
  }

  if (empId === proposedManagerEmpId) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_REPORTING_CYCLE",
      cyclePath: [empId, proposedManagerEmpId],
      message:
        "422 Unprocessable Entity: Reporting cycle detected — an employee cannot report to themselves.",
    };
  }

  const byId = new Map<string, GovernanceEmployeeLike>();
  for (const employee of employees) {
    byId.set(employee.emp_id, employee);
  }

  const proposedManager = byId.get(proposedManagerEmpId);
  if (!proposedManager) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_MANAGER_NOT_FOUND",
      message: "422 Unprocessable Entity: Selected reporting manager does not exist.",
    };
  }

  if (proposedManager.emp_lifecycle_status === "SEPARATED") {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_MANAGER_INACTIVE",
      message:
        "422 Unprocessable Entity: Separated staff members cannot be assigned as an active reporting manager.",
    };
  }

  const visited = new Set<string>([empId]);
  const chain: string[] = [empId];
  let cursorId: string | null = proposedManagerEmpId;

  while (cursorId) {
    chain.push(cursorId);

    if (cursorId === empId) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_REPORTING_CYCLE",
        cyclePath: chain,
        message: `422 Unprocessable Entity: Multi-hop reporting cycle detected (${chain.join(" -> ")}). Choose a manager outside this reporting chain.`,
      };
    }

    if (visited.has(cursorId)) {
      break;
    }

    visited.add(cursorId);
    const current = byId.get(cursorId);
    cursorId = current?.emp_reports_to_emp_id ?? null;
  }

  return {
    ok: true,
    httpStatus: 200,
    message: "Reporting hierarchy verified with zero cycles.",
  };
}

/**
 * Checks whether a target OU path falls within a delegated scope's coverage.
 */
export function isUnitCoveredByDelegatedScope(
  scopeUnit: SetupOrgUnit,
  targetUnit: SetupOrgUnit,
  includeChildren: boolean
): boolean {
  if (scopeUnit.ou_id === targetUnit.ou_id) {
    return true;
  }
  if (!includeChildren) {
    return false;
  }
  return targetUnit.ou_materialized_path.startsWith(
    scopeUnit.ou_materialized_path
  );
}

/**
 * Lightweight RFC 4180 CSV line parser (supports double-quoted fields and
 * escaped quotes without external dependencies).
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];

    if (inQuotes) {
      if (ch === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  fields.push(current.trim());
  return fields;
}

function extractEmailDomain(email: string): string {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");
  if (atIndex <= 0) return "";
  return normalized.slice(atIndex + 1);
}

/**
 * Transactional Bulk CSV validator for active staff roster imports.
 * Required header columns:
 *   `employee_code,legal_full_name,job_title,email,ou_code,reports_to_code`
 *
 * Returns `ok: true` with `validRows` ONLY when every row passes all
 * constraints; otherwise returns `ok: false` with `validRows: []` and exact
 * row-level errors so the UI commits atomically or commits zero rows.
 */
export function validateBulkCsvRows(
  csvText: string,
  context: BulkCsvValidationContext
): BulkCsvValidationResult {
  const { units, existingEmployees, emailPolicy, verifiedDomain } = context;

  const rawLines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n");

  const nonEmptyLines: { readonly rowNumber: number; readonly text: string }[] =
    [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const trimmed = rawLines[i].trim();
    if (trimmed.length > 0) {
      nonEmptyLines.push({ rowNumber: i + 1, text: rawLines[i] });
    }
  }

  if (nonEmptyLines.length === 0) {
    return {
      ok: false,
      totalRows: 0,
      validRows: [],
      previewRows: [],
      errors: [
        {
          rowNumber: 1,
          field: "csv",
          code: "CSV_EMPTY",
          message:
            "Paste or load CSV rows beginning with the required header line.",
        },
      ],
    };
  }

  const headerLine = nonEmptyLines[0];
  const parsedHeaders = parseCsvLine(headerLine.text).map((h) =>
    h.trim().toLowerCase()
  );

  const headerIndexMap = new Map<string, number>();
  parsedHeaders.forEach((header, idx) => {
    if (!headerIndexMap.has(header)) {
      headerIndexMap.set(header, idx);
    }
  });

  const missingHeaders = REQUIRED_BULK_CSV_HEADERS.filter(
    (required) => !headerIndexMap.has(required)
  );
  if (missingHeaders.length > 0) {
    return {
      ok: false,
      totalRows: Math.max(0, nonEmptyLines.length - 1),
      validRows: [],
      previewRows: [],
      errors: [
        {
          rowNumber: headerLine.rowNumber,
          field: "header",
          code: "CSV_MISSING_HEADER",
          message: `Missing required CSV column(s): ${missingHeaders.join(", ")}. Expected header: ${REQUIRED_BULK_CSV_HEADERS.join(",")}.`,
        },
      ],
    };
  }

  const dataLines = nonEmptyLines.slice(1);
  if (dataLines.length === 0) {
    return {
      ok: false,
      totalRows: 0,
      validRows: [],
      previewRows: [],
      errors: [
        {
          rowNumber: headerLine.rowNumber,
          field: "csv",
          code: "CSV_EMPTY",
          message: "CSV header is valid, but zero staff rows were provided.",
        },
      ],
    };
  }

  // Build unit lookup by slug and id (case-insensitive)
  const unitLookup = new Map<string, SetupOrgUnit>();
  for (const unit of units) {
    unitLookup.set(unit.ou_slug.toLowerCase(), unit);
    unitLookup.set(unit.ou_id.toLowerCase(), unit);
  }

  // Existing employee code & email lookups
  const existingCodeToEmp = new Map<string, GovernanceEmployeeLike>();
  const existingEmails = new Set<string>();
  for (const emp of existingEmployees) {
    if (emp.emp_code) {
      existingCodeToEmp.set(emp.emp_code.trim().toLowerCase(), emp);
    }
    if (emp.emp_email) {
      existingEmails.add(emp.emp_email.trim().toLowerCase());
    }
  }

  const normalizedDomainCheck = validateCorporateDomain(verifiedDomain);
  const lockedDomain = normalizedDomainCheck.valid
    ? normalizedDomainCheck.normalizedHostname
    : verifiedDomain.trim().toLowerCase();

  const errors: BulkCsvRowError[] = [];
  const previewRows: BulkCsvValidatedRow[] = [];
  const batchCodesSeen = new Map<string, number>();
  const batchEmailsSeen = new Map<string, number>();

  interface ProvisionalRow {
    readonly rowNumber: number;
    readonly syntheticEmpId: string;
    readonly employee_code: string;
    readonly normalizedCode: string;
    readonly legal_full_name: string;
    readonly job_title: string;
    readonly email: string;
    readonly ou_code: string;
    readonly resolved_ou_id: string;
    readonly resolved_ou_name: string;
    readonly reports_to_code: string | null;
  }

  const provisionalRows: ProvisionalRow[] = [];

  for (let idx = 0; idx < dataLines.length; idx += 1) {
    const { rowNumber, text } = dataLines[idx];
    const cols = parseCsvLine(text);

    const getField = (key: (typeof REQUIRED_BULK_CSV_HEADERS)[number]): string => {
      const colIndex = headerIndexMap.get(key);
      if (colIndex === undefined) return "";
      return (cols[colIndex] ?? "").trim();
    };

    const employeeCode = getField("employee_code");
    const legalFullName = getField("legal_full_name");
    const jobTitle = getField("job_title");
    const email = getField("email").toLowerCase();
    const ouCode = getField("ou_code");
    const reportsToCodeRaw = getField("reports_to_code");
    const reportsToCode = reportsToCodeRaw.length > 0 ? reportsToCodeRaw : null;

    if (!employeeCode) {
      errors.push({
        rowNumber,
        field: "employee_code",
        code: "CSV_MISSING_REQUIRED_FIELD",
        message: `Row ${rowNumber}: employee_code is required.`,
      });
    }

    if (legalFullName.length < 2) {
      errors.push({
        rowNumber,
        field: "legal_full_name",
        code: "CSV_MISSING_REQUIRED_FIELD",
        message: `Row ${rowNumber}: legal_full_name must be at least 2 characters.`,
      });
    }

    if (jobTitle.length < 2) {
      errors.push({
        rowNumber,
        field: "job_title",
        code: "CSV_MISSING_REQUIRED_FIELD",
        message: `Row ${rowNumber}: job_title (display-only metadata) is required.`,
      });
    }

    // Employee code uniqueness
    const normalizedCode = employeeCode.toLowerCase();
    if (normalizedCode) {
      if (existingCodeToEmp.has(normalizedCode)) {
        errors.push({
          rowNumber,
          field: "employee_code",
          code: "CSV_DUPLICATE_EMPLOYEE_CODE",
          message: `Row ${rowNumber}: employee_code "${employeeCode}" already exists in the roster.`,
        });
      } else if (batchCodesSeen.has(normalizedCode)) {
        errors.push({
          rowNumber,
          field: "employee_code",
          code: "CSV_DUPLICATE_EMPLOYEE_CODE",
          message: `Row ${rowNumber}: duplicate employee_code "${employeeCode}" (already appeared on row ${batchCodesSeen.get(normalizedCode)}).`,
        });
      } else {
        batchCodesSeen.set(normalizedCode, rowNumber);
      }
    }

    // Email syntax, uniqueness, shared inbox, and corporate domain lock
    if (!email) {
      errors.push({
        rowNumber,
        field: "email",
        code: "CSV_MISSING_REQUIRED_FIELD",
        message: `Row ${rowNumber}: email is required.`,
      });
    } else if (!isValidEmailSyntax(email)) {
      errors.push({
        rowNumber,
        field: "email",
        code: "CSV_INVALID_EMAIL_SYNTAX",
        message: `Row ${rowNumber}: "${email}" is not a valid email address.`,
      });
    } else {
      if (isSharedMailboxEmail(email)) {
        errors.push({
          rowNumber,
          field: "email",
          code: "CSV_SHARED_MAILBOX_BLOCKED",
          message: `Row ${rowNumber}: shared/role inbox "${email}" is blocked — every staff member requires an individual named mailbox.`,
        });
      }

      if (emailPolicy === "CORPORATE_DOMAIN_ONLY") {
        const emailDomain = extractEmailDomain(email);
        if (!lockedDomain || emailDomain !== lockedDomain) {
          errors.push({
            rowNumber,
            field: "email",
            code: "CSV_CORPORATE_DOMAIN_REQUIRED",
            message: `Row ${rowNumber}: email "${email}" violates CORPORATE_DOMAIN_ONLY policy (must end with @${lockedDomain || "verified-domain"}).`,
          });
        }
      }

      if (existingEmails.has(email)) {
        errors.push({
          rowNumber,
          field: "email",
          code: "CSV_DUPLICATE_EMAIL",
          message: `Row ${rowNumber}: email "${email}" is already assigned to another staff member.`,
        });
      } else if (batchEmailsSeen.has(email)) {
        errors.push({
          rowNumber,
          field: "email",
          code: "CSV_DUPLICATE_EMAIL",
          message: `Row ${rowNumber}: duplicate email "${email}" (already appeared on row ${batchEmailsSeen.get(email)}).`,
        });
      } else {
        batchEmailsSeen.set(email, rowNumber);
      }
    }

    // Organization Unit lookup
    const matchedUnit = ouCode ? unitLookup.get(ouCode.toLowerCase()) : undefined;
    if (!ouCode) {
      errors.push({
        rowNumber,
        field: "ou_code",
        code: "CSV_MISSING_REQUIRED_FIELD",
        message: `Row ${rowNumber}: ou_code is required.`,
      });
    } else if (!matchedUnit) {
      errors.push({
        rowNumber,
        field: "ou_code",
        code: "CSV_UNKNOWN_ORG_UNIT",
        message: `Row ${rowNumber}: organization unit "${ouCode}" does not match any active org_units slug or ID.`,
      });
    }

    const rowObj: BulkCsvValidatedRow = {
      rowNumber,
      employee_code: employeeCode,
      legal_full_name: legalFullName,
      job_title: jobTitle,
      email,
      ou_code: ouCode,
      resolved_ou_id: matchedUnit?.ou_id ?? "",
      resolved_ou_name: matchedUnit?.ou_name ?? "Unknown unit",
      reports_to_code: reportsToCode,
    };
    previewRows.push(rowObj);

    provisionalRows.push({
      ...rowObj,
      syntheticEmpId: `csv-row-${rowNumber}`,
      normalizedCode,
    });
  }

  // Second pass: validate `reports_to_code` references & reporting cycles
  const batchCodeToSyntheticId = new Map<string, string>();
  for (const row of provisionalRows) {
    if (row.normalizedCode && !batchCodeToSyntheticId.has(row.normalizedCode)) {
      batchCodeToSyntheticId.set(row.normalizedCode, row.syntheticEmpId);
    }
  }

  const combinedEmployees: GovernanceEmployeeLike[] = [
    ...existingEmployees,
    ...provisionalRows.map((row) => {
      let resolvedManagerId: string | null = null;
      if (row.reports_to_code) {
        const managerKey = row.reports_to_code.toLowerCase();
        const existingManager = existingCodeToEmp.get(managerKey);
        if (existingManager) {
          resolvedManagerId = existingManager.emp_id;
        } else {
          resolvedManagerId = batchCodeToSyntheticId.get(managerKey) ?? null;
        }
      }

      return {
        emp_id: row.syntheticEmpId,
        emp_code: row.employee_code,
        emp_email: row.email,
        emp_ou_id: row.resolved_ou_id,
        emp_reports_to_emp_id: resolvedManagerId,
        emp_lifecycle_status: "ACTIVE" as const,
      };
    }),
  ];

  for (const row of provisionalRows) {
    if (!row.reports_to_code) continue;

    const managerKey = row.reports_to_code.toLowerCase();
    const existingManager = existingCodeToEmp.get(managerKey);
    const batchManagerId = batchCodeToSyntheticId.get(managerKey);

    if (!existingManager && !batchManagerId) {
      errors.push({
        rowNumber: row.rowNumber,
        field: "reports_to_code",
        code: "CSV_UNKNOWN_MANAGER",
        message: `Row ${row.rowNumber}: reports_to_code "${row.reports_to_code}" does not match any existing staff member or row in this CSV.`,
      });
      continue;
    }

    if (
      existingManager &&
      existingManager.emp_lifecycle_status === "SEPARATED"
    ) {
      errors.push({
        rowNumber: row.rowNumber,
        field: "reports_to_code",
        code: "CSV_INACTIVE_MANAGER",
        message: `Row ${row.rowNumber}: reports_to_code "${row.reports_to_code}" refers to a separated employee.`,
      });
      continue;
    }

    const proposedManagerId = existingManager
      ? existingManager.emp_id
      : (batchManagerId ?? null);

    const cycleCheck = detectReportingCycle(
      combinedEmployees,
      row.syntheticEmpId,
      proposedManagerId
    );
    if (!cycleCheck.ok) {
      errors.push({
        rowNumber: row.rowNumber,
        field: "reports_to_code",
        code: "422_REPORTING_CYCLE",
        message: `Row ${row.rowNumber} (${row.employee_code || "unnamed"}): ${cycleCheck.message}`,
      });
    }
  }

  const ok = errors.length === 0 && previewRows.length > 0;

  return {
    ok,
    totalRows: previewRows.length,
    validRows: ok ? previewRows : [],
    previewRows,
    errors,
  };
}
