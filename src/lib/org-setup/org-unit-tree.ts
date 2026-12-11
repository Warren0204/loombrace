/**
 * Pure deterministic Organization Unit (`org_units`) tree and corporate domain
 * validation helpers for the Progressive Organization Setup Wizard.
 *
 * Standards aligned:
 * - Materialized path hierarchy (`ou_materialized_path`) supporting flat SMEs,
 *   departmental SMEs, and multi-site / account BPO structures in one schema.
 * - OWASP ASVS V6.3 / S-04 hostname hygiene: rejects schemes, wildcards,
 *   paths, ports, invalid labels, and personal webmail providers when
 *   `CORPORATE_DOMAIN_ONLY` is selected.
 * - Zero side effects, zero DOM/storage dependencies, linear-time validation.
 */

export interface SetupOrgUnit {
  readonly ou_id: string;
  readonly ou_org_id: string;
  readonly ou_parent_id: string | null;
  readonly ou_name: string;
  readonly ou_slug: string;
  readonly ou_materialized_path: string;
  readonly ou_depth: number;
  readonly ou_is_root: boolean;
}

export interface SetupOrgUnitSeed {
  readonly ou_id: string;
  readonly ou_org_id: string;
  readonly ou_parent_id: string | null;
  readonly ou_name: string;
  readonly ou_slug?: string;
  readonly ou_is_root?: boolean;
}

export type OrgUnitTreeErrorCode =
  | "EMPTY_NAME"
  | "NAME_TOO_LONG"
  | "PARENT_NOT_FOUND"
  | "UNIT_NOT_FOUND"
  | "DUPLICATE_SIBLING"
  | "MAX_DEPTH_EXCEEDED"
  | "ROOT_DELETE_BLOCKED"
  | "PARENT_HAS_CHILDREN";

export type OrgUnitTreeResult =
  | {
      readonly ok: true;
      readonly units: readonly SetupOrgUnit[];
      readonly affectedUnit: SetupOrgUnit;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly units: readonly SetupOrgUnit[];
      readonly code: OrgUnitTreeErrorCode;
      readonly message: string;
    };

export type CorporateDomainReasonCode =
  | "VALID_CORPORATE_DOMAIN"
  | "ERR_EMPTY_HOSTNAME"
  | "ERR_SCHEME_NOT_ALLOWED"
  | "ERR_WILDCARD_NOT_ALLOWED"
  | "ERR_EMAIL_NOT_HOSTNAME"
  | "ERR_PATH_OR_PORT_NOT_ALLOWED"
  | "ERR_INVALID_HOSTNAME"
  | "ERR_PERSONAL_WEBMAIL_BLOCKED";

export interface CorporateDomainValidationResult {
  readonly valid: boolean;
  readonly normalizedHostname: string;
  readonly dnsTxtHost: string | null;
  readonly reasonCode: CorporateDomainReasonCode;
  readonly message: string;
}

export const MAX_ORG_UNIT_NAME_LENGTH = 64;
export const MAX_ORG_UNIT_DEPTH = 5;

export const BLOCKED_PERSONAL_WEBMAIL_DOMAINS: readonly string[] = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.com.ph",
  "ymail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
] as const;

const PERSONAL_WEBMAIL_SET = new Set<string>(BLOCKED_PERSONAL_WEBMAIL_DOMAINS);
const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DNS_TLD_PATTERN = /^[a-z]{2,63}$/;

/**
 * Converts an organization unit display name into a clean lowercase URL/path slug.
 */
export function slugifyOrgUnit(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return cleaned || "unit";
}

function resolveUnitSlug(
  name: string,
  explicitSlug: string | undefined,
  isRoot: boolean
): string {
  const trimmedExplicit = explicitSlug?.trim();
  if (trimmedExplicit) {
    return slugifyOrgUnit(trimmedExplicit);
  }
  if (isRoot && name.trim().toLowerCase() === "headquarters") {
    return "hq";
  }
  return slugifyOrgUnit(name);
}

/**
 * Rebuilds slash-delimited `ou_materialized_path` values, depth counts, and
 * deterministic pre-order tree traversal for a list of organization units.
 *
 * Guarantees cycle safety and sibling slug uniqueness.
 */
export function rebuildMaterializedPaths(
  units: readonly SetupOrgUnitSeed[]
): SetupOrgUnit[] {
  if (units.length === 0) {
    return [];
  }

  const byId = new Map<string, SetupOrgUnitSeed>();
  for (const unit of units) {
    byId.set(unit.ou_id, unit);
  }

  const childrenByParent = new Map<string | null, SetupOrgUnitSeed[]>();
  const roots: SetupOrgUnitSeed[] = [];

  for (const unit of units) {
    const hasValidParent =
      unit.ou_parent_id !== null &&
      unit.ou_parent_id !== unit.ou_id &&
      byId.has(unit.ou_parent_id);

    if (!hasValidParent || unit.ou_is_root) {
      roots.push(unit);
    } else {
      const bucket = childrenByParent.get(unit.ou_parent_id) ?? [];
      bucket.push(unit);
      childrenByParent.set(unit.ou_parent_id, bucket);
    }
  }

  const rebuilt: SetupOrgUnit[] = [];
  const visited = new Set<string>();

  const visit = (
    node: SetupOrgUnitSeed,
    parentId: string | null,
    parentPath: string,
    depth: number,
    siblingSlugs: Set<string>
  ) => {
    if (visited.has(node.ou_id)) {
      return;
    }
    visited.add(node.ou_id);

    const isRoot = parentId === null;
    const baseSlug = resolveUnitSlug(node.ou_name, node.ou_slug, isRoot);
    let uniqueSlug = baseSlug;
    let suffix = 2;
    while (siblingSlugs.has(uniqueSlug)) {
      uniqueSlug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    siblingSlugs.add(uniqueSlug);

    const materializedPath = isRoot
      ? `/${uniqueSlug}/`
      : `${parentPath}${uniqueSlug}/`;

    rebuilt.push({
      ou_id: node.ou_id,
      ou_org_id: node.ou_org_id,
      ou_parent_id: parentId,
      ou_name: node.ou_name.trim(),
      ou_slug: uniqueSlug,
      ou_materialized_path: materializedPath,
      ou_depth: depth,
      ou_is_root: isRoot,
    });

    const directChildren = childrenByParent.get(node.ou_id) ?? [];
    const childSlugs = new Set<string>();
    for (const child of directChildren) {
      visit(child, node.ou_id, materializedPath, depth + 1, childSlugs);
    }
  };

  const rootSlugs = new Set<string>();
  for (const root of roots) {
    visit(root, null, "", 0, rootSlugs);
  }

  // Fallback for any unreachable cycle nodes so no unit is silently dropped
  for (const unit of units) {
    if (!visited.has(unit.ou_id)) {
      visit(unit, null, "", 0, rootSlugs);
    }
  }

  return rebuilt;
}

function buildDeterministicUnitId(
  units: readonly SetupOrgUnit[],
  slug: string
): string {
  const existingIds = new Set(units.map((unit) => unit.ou_id));
  const base = `ou_${slug.replace(/-/g, "_")}`;
  if (!existingIds.has(base)) {
    return base;
  }

  let counter = 2;
  while (existingIds.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
}

/**
 * Adds a child organization unit beneath `parentId` and recomputes all
 * materialized paths and depths deterministically.
 */
export function addChildOrgUnit(
  units: readonly SetupOrgUnit[],
  parentId: string,
  rawName: string
): OrgUnitTreeResult {
  const trimmedName = rawName.trim();
  if (trimmedName.length < 2) {
    return {
      ok: false,
      units,
      code: "EMPTY_NAME",
      message: "Enter at least 2 characters for the new organization unit name.",
    };
  }

  if (trimmedName.length > MAX_ORG_UNIT_NAME_LENGTH) {
    return {
      ok: false,
      units,
      code: "NAME_TOO_LONG",
      message: `Organization unit names must be ${MAX_ORG_UNIT_NAME_LENGTH} characters or fewer.`,
    };
  }

  const parent = units.find((unit) => unit.ou_id === parentId);
  if (!parent) {
    return {
      ok: false,
      units,
      code: "PARENT_NOT_FOUND",
      message: "Selected parent organization unit could not be found.",
    };
  }

  if (parent.ou_depth >= MAX_ORG_UNIT_DEPTH) {
    return {
      ok: false,
      units,
      code: "MAX_DEPTH_EXCEEDED",
      message: `Maximum hierarchy depth (${MAX_ORG_UNIT_DEPTH}) reached under "${parent.ou_name}". Add the unit at a higher branch.`,
    };
  }

  const duplicateSibling = units.some(
    (unit) =>
      unit.ou_parent_id === parentId &&
      unit.ou_name.trim().toLowerCase() === trimmedName.toLowerCase()
  );
  if (duplicateSibling) {
    return {
      ok: false,
      units,
      code: "DUPLICATE_SIBLING",
      message: `A unit named "${trimmedName}" already exists under "${parent.ou_name}". Choose a distinct sibling name.`,
    };
  }

  const slug = slugifyOrgUnit(trimmedName);
  const nextId = buildDeterministicUnitId(units, slug);

  const nextSeeds: SetupOrgUnitSeed[] = [
    ...units,
    {
      ou_id: nextId,
      ou_org_id: parent.ou_org_id,
      ou_parent_id: parent.ou_id,
      ou_name: trimmedName,
      ou_slug: slug,
      ou_is_root: false,
    },
  ];

  const rebuilt = rebuildMaterializedPaths(nextSeeds);
  const created = rebuilt.find((unit) => unit.ou_id === nextId);

  if (!created) {
    return {
      ok: false,
      units,
      code: "UNIT_NOT_FOUND",
      message: "Could not append the new organization unit.",
    };
  }

  return {
    ok: true,
    units: rebuilt,
    affectedUnit: created,
    message: `Added "${created.ou_name}" at ${created.ou_materialized_path}.`,
  };
}

/**
 * Renames an organization unit and cascades updated `ou_materialized_path`
 * values to all descendant units.
 */
export function renameOrgUnit(
  units: readonly SetupOrgUnit[],
  unitId: string,
  rawName: string
): OrgUnitTreeResult {
  const trimmedName = rawName.trim();
  if (trimmedName.length < 2) {
    return {
      ok: false,
      units,
      code: "EMPTY_NAME",
      message: "Enter at least 2 characters for the organization unit name.",
    };
  }

  if (trimmedName.length > MAX_ORG_UNIT_NAME_LENGTH) {
    return {
      ok: false,
      units,
      code: "NAME_TOO_LONG",
      message: `Organization unit names must be ${MAX_ORG_UNIT_NAME_LENGTH} characters or fewer.`,
    };
  }

  const target = units.find((unit) => unit.ou_id === unitId);
  if (!target) {
    return {
      ok: false,
      units,
      code: "UNIT_NOT_FOUND",
      message: "Selected organization unit could not be found.",
    };
  }

  const duplicateSibling = units.some(
    (unit) =>
      unit.ou_id !== unitId &&
      unit.ou_parent_id === target.ou_parent_id &&
      unit.ou_name.trim().toLowerCase() === trimmedName.toLowerCase()
  );
  if (duplicateSibling) {
    return {
      ok: false,
      units,
      code: "DUPLICATE_SIBLING",
      message: `Another sibling unit is already named "${trimmedName}". Choose a unique name within this branch.`,
    };
  }

  const nextSlug =
    target.ou_is_root && trimmedName.toLowerCase() === "headquarters"
      ? "hq"
      : slugifyOrgUnit(trimmedName);

  const nextSeeds: SetupOrgUnitSeed[] = units.map((unit) =>
    unit.ou_id === unitId
      ? {
          ...unit,
          ou_name: trimmedName,
          ou_slug: nextSlug,
        }
      : unit
  );

  const rebuilt = rebuildMaterializedPaths(nextSeeds);
  const updated = rebuilt.find((unit) => unit.ou_id === unitId);

  if (!updated) {
    return {
      ok: false,
      units,
      code: "UNIT_NOT_FOUND",
      message: "Could not rename the selected organization unit.",
    };
  }

  return {
    ok: true,
    units: rebuilt,
    affectedUnit: updated,
    message: `Renamed unit to "${updated.ou_name}" (${updated.ou_materialized_path}).`,
  };
}

/**
 * Removes a leaf organization unit. Blocks deletion of the root HQ unit and
 * blocks deletion of any parent unit while child units exist.
 */
export function removeLeafOrgUnit(
  units: readonly SetupOrgUnit[],
  unitId: string
): OrgUnitTreeResult {
  const target = units.find((unit) => unit.ou_id === unitId);
  if (!target) {
    return {
      ok: false,
      units,
      code: "UNIT_NOT_FOUND",
      message: "Selected organization unit could not be found.",
    };
  }

  if (target.ou_is_root || target.ou_parent_id === null) {
    return {
      ok: false,
      units,
      code: "ROOT_DELETE_BLOCKED",
      message: `Root unit "${target.ou_name}" is protected and cannot be deleted. Rename it instead if needed.`,
    };
  }

  const childCount = units.filter((unit) => unit.ou_parent_id === unitId).length;
  if (childCount > 0) {
    return {
      ok: false,
      units,
      code: "PARENT_HAS_CHILDREN",
      message: `Cannot remove "${target.ou_name}" while ${childCount} child ${childCount === 1 ? "unit exists" : "units exist"}. Remove leaf child units first.`,
    };
  }

  const remaining = rebuildMaterializedPaths(
    units.filter((unit) => unit.ou_id !== unitId)
  );

  return {
    ok: true,
    units: remaining,
    affectedUnit: target,
    message: `Removed leaf unit "${target.ou_name}" (${target.ou_materialized_path}).`,
  };
}

/**
 * Checks whether a corporate domain hostname is safe for DNS TXT ownership
 * verification under `CORPORATE_DOMAIN_ONLY` mode (ASVS V6.3 / S-04).
 *
 * Rejects URL schemes, wildcards, email addresses, paths/ports, malformed
 * labels, and personal webmail providers.
 */
export function validateCorporateDomain(
  hostname: string
): CorporateDomainValidationResult {
  const trimmed = hostname.trim();

  if (trimmed.length === 0) {
    return {
      valid: false,
      normalizedHostname: "",
      dnsTxtHost: null,
      reasonCode: "ERR_EMPTY_HOSTNAME",
      message:
        "Enter your organization's corporate domain hostname (for example, cebuwave.example).",
    };
  }

  const lower = trimmed.toLowerCase();

  if (
    lower.includes("://") ||
    lower.startsWith("http:") ||
    lower.startsWith("https:") ||
    lower.startsWith("mailto:")
  ) {
    return {
      valid: false,
      normalizedHostname: lower,
      dnsTxtHost: null,
      reasonCode: "ERR_SCHEME_NOT_ALLOWED",
      message:
        "Remove URL schemes such as https:// — enter only the bare domain hostname.",
    };
  }

  if (lower.includes("*")) {
    return {
      valid: false,
      normalizedHostname: lower,
      dnsTxtHost: null,
      reasonCode: "ERR_WILDCARD_NOT_ALLOWED",
      message:
        "Wildcard domains (such as *.company.example) are not allowed. Enter an exact corporate hostname.",
    };
  }

  if (lower.includes("@")) {
    return {
      valid: false,
      normalizedHostname: lower,
      dnsTxtHost: null,
      reasonCode: "ERR_EMAIL_NOT_HOSTNAME",
      message:
        "Enter only the corporate domain after @ (for example, cebuwave.example), not a full email address.",
    };
  }

  if (/[\s/?#:]/.test(lower)) {
    return {
      valid: false,
      normalizedHostname: lower,
      dnsTxtHost: null,
      reasonCode: "ERR_PATH_OR_PORT_NOT_ALLOWED",
      message:
        "Remove paths, ports, spaces, or query strings — enter a bare DNS hostname.",
    };
  }

  if (
    lower.length > 253 ||
    lower.startsWith(".") ||
    lower.endsWith(".") ||
    !lower.includes(".")
  ) {
    return {
      valid: false,
      normalizedHostname: lower,
      dnsTxtHost: null,
      reasonCode: "ERR_INVALID_HOSTNAME",
      message:
        "Enter a valid fully qualified domain hostname with at least one dot (for example, cebuwave.example).",
    };
  }

  const labels = lower.split(".");
  const tld = labels[labels.length - 1] ?? "";
  const hasValidLabels =
    labels.length >= 2 &&
    labels.every((label) => DNS_LABEL_PATTERN.test(label)) &&
    DNS_TLD_PATTERN.test(tld);

  if (!hasValidLabels) {
    return {
      valid: false,
      normalizedHostname: lower,
      dnsTxtHost: null,
      reasonCode: "ERR_INVALID_HOSTNAME",
      message:
        "Domain labels may only contain letters, digits, and internal hyphens, ending with a valid top-level domain.",
    };
  }

  const isPersonalWebmail =
    PERSONAL_WEBMAIL_SET.has(lower) ||
    BLOCKED_PERSONAL_WEBMAIL_DOMAINS.some((blocked) =>
      lower.endsWith(`.${blocked}`)
    );

  if (isPersonalWebmail) {
    return {
      valid: false,
      normalizedHostname: lower,
      dnsTxtHost: null,
      reasonCode: "ERR_PERSONAL_WEBMAIL_BLOCKED",
      message: `Personal webmail domains (${lower}) cannot be locked in Corporate Domain Mode. Choose Flexible SME Mode or enter a domain your organization controls.`,
    };
  }

  return {
    valid: true,
    normalizedHostname: lower,
    dnsTxtHost: `_verification.${lower}`,
    reasonCode: "VALID_CORPORATE_DOMAIN",
    message: `Hostname "${lower}" is ready for DNS TXT ownership verification at _verification.${lower}.`,
  };
}
