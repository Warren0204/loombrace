import { describe, expect, it } from "vitest";
import {
  computeNsdOverlap,
  computeUtcNsdMinutes,
  resolveAuthoritativePunchTimestamp,
  validateShiftBreakPolicy,
} from "@/lib/attendance/break-validator";
import {
  computeBillingWebhookHmac,
  evaluateEntitlementQuota,
  evaluateWebhookEventIdempotency,
  verifyBillingWebhookSignature,
} from "@/lib/billing/webhook-security";
import type {
  VaultPresignGetEvent,
  WorkspacePreBoardingHire,
} from "@/lib/fixtures/workspace-hr-ops";
import type {
  PreBoardingChecklistSlot,
  PreBoardingEsignEnvelope,
} from "@/lib/fixtures/workspace-preboarding";
import type { WorkspaceSelfDocument } from "@/lib/fixtures/workspace-self-service";
import type { SetupOrgUnit } from "@/lib/org-setup/org-unit-tree";
import {
  buildAblyTokenCapabilityMap,
  buildScopedPresenceChannel,
  resolveRealtimeTransportMode,
  validateScopedPresenceChannel,
} from "@/lib/realtime/channel-scope";
import {
  buildSpiStrippedItProvisioningDto,
  computeStatutoryRetentionUntil,
  evaluatePresignedGetAccess,
  validateDocumentDisposal,
  validateEnfReturnArchive,
  validateItProvisioningDispatch,
} from "@/lib/workspace/hr-ops";
import {
  buildSpiStrippedPresenceDto,
  validateWebhookEndpoint,
} from "@/lib/workspace/operations-engine";
import {
  validatePreBoardingEsign,
  validatePreBoardingUpload,
} from "@/lib/workspace/preboarding";
import {
  buildDbnmsAsirPacket,
  evaluatePresignGetAnomaly,
} from "@/lib/workspace/probation-compliance";
import {
  evaluateMealDutyFreeReclassification,
  validateTier1EsignSubmission,
} from "@/lib/workspace/self-service";
import type {
  ActiveMemberContext,
  AuthzEmployeeNode,
} from "@/lib/workspace/team-access";

const TEST_ORG_ID = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
const TEST_OTHER_ORG_ID = "bbbbbbbb-bbbb-4bbb-8bbb-000000000002";
const TEST_OU_HQ_ID = "aaaaaaaa-aaaa-4aaa-8aaa-000000000011";
const TEST_OU_OPS_ID = "aaaaaaaa-aaaa-4aaa-8aaa-000000000012";
const TEST_OU_FIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-000000000013";

const TEST_ORG_UNITS: readonly SetupOrgUnit[] = [
  {
    ou_id: TEST_OU_HQ_ID,
    ou_org_id: TEST_ORG_ID,
    ou_parent_id: null,
    ou_name: "Headquarters",
    ou_slug: "hq",
    ou_materialized_path: "/hq/",
    ou_depth: 0,
    ou_is_root: true,
  },
  {
    ou_id: TEST_OU_OPS_ID,
    ou_org_id: TEST_ORG_ID,
    ou_parent_id: TEST_OU_HQ_ID,
    ou_name: "Operations Division",
    ou_slug: "operations",
    ou_materialized_path: "/hq/operations/",
    ou_depth: 1,
    ou_is_root: false,
  },
  {
    ou_id: TEST_OU_FIN_ID,
    ou_org_id: TEST_ORG_ID,
    ou_parent_id: TEST_OU_HQ_ID,
    ou_name: "Finance & Payroll",
    ou_slug: "finance",
    ou_materialized_path: "/hq/finance/",
    ou_depth: 1,
    ou_is_root: false,
  },
];

function createActor(
  overrides: Partial<ActiveMemberContext> = {}
): ActiveMemberContext {
  return {
    mem_id: "mem-admin-001",
    emp_id: "emp-admin-001",
    emp_code: "CW-002",
    emp_legal_full_name: "Camille Soriano",
    grp_code: "PEOPLE_ADMIN",
    grp_name: "Global People Admin",
    grp_privilege_rank: 80,
    mem_aal2_verified: true,
    mem_is_dpo: true,
    mgs_scope_type: "ALL",
    authorizedScopes: [
      {
        mgs_id: "mgs-001",
        mgs_scope_type: "ALL",
        ou_id: TEST_OU_HQ_ID,
        ou_name: "All Organization Units",
        ou_materialized_path: "/",
        mgs_include_children: true,
      },
    ],
    capabilities: new Set([
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "onboarding.desk.manage",
      "self.vault.view_own",
    ]),
    scopedOuPaths: ["/"],
    primaryOuId: TEST_OU_HQ_ID,
    primaryOuPath: "/",
    primaryOuName: "All Organization Units",
    reportsToEmpId: null,
    isAttendanceTracked: true,
    isOwner: false,
    isGlobalScope: true,
    isGlobalPreview: true,
    isOuScopedHr: false,
    teamScopeMode: "GLOBAL_PREVIEW",
    homeRoute: "/vault",
    directReportEmpIds: [],
    indirectReportEmpIds: [],
    reportingTreeEmpIds: [],
    ...overrides,
  };
}

function createDoc(
  overrides: Partial<WorkspaceSelfDocument> = {}
): WorkspaceSelfDocument {
  return {
    doc_id: "doc-test-001",
    doc_org_id: TEST_ORG_ID,
    doc_emp_id: "emp-staff-007",
    doc_ou_id: TEST_OU_OPS_ID,
    doc_tpl_code: "PH-OFFER-CONTRACT",
    doc_tpl_version: "v1",
    doc_title: "Probationary Employment Contract",
    doc_type: "CONTRACT",
    doc_is_health_spi: false,
    doc_av_scan_status: "CLEAN",
    doc_storage_object_key: "r2://test/201/emp-staff-007/contract.pdf",
    doc_status: "VERIFIED",
    doc_retention_class: "CIVIL_CONTRACT_4Y",
    doc_retention_until: "2026-06-15",
    doc_waiver_days_remaining: null,
    doc_waiver_window_days: null,
    doc_rejection_reason: null,
    doc_legal_hold: false,
    doc_legal_hold_reason: null,
    doc_file_name: "employment-contract.pdf",
    doc_mime_type: "application/pdf",
    doc_file_bytes: 256_000,
    doc_submitted_at_utc: "2026-01-10T08:00:00Z",
    doc_verified_by_name: "Camille Soriano",
    doc_verified_at_utc: "2026-01-11T08:00:00Z",
    doc_sha256_preview: "sha256:12345678…abcd",
    tpl_requires_esign: false,
    tpl_requires_notarization: false,
    esg_id: null,
    esg_tier: null,
    esg_body_clauses: [],
    esg_certificate: null,
    esg_enf_accredited_providers: ["Twala", "QLegal", "NotarizeIT"],
    ...overrides,
  };
}

// =============================================================================
// SEC-11: Philippine Labor Code Art. 85 / 86 & IRR Book III Rule I Sec. 7
//         Property & Boundary Suite (20+ deterministic cases)
// =============================================================================
describe("SEC-11: Philippine Labor Code Break, NSD & Clock Integrity Engine", () => {
  it.each([0, 5, 10, 15, 19])(
    "blocks meal duration %dm (< 20m statutory floor) with 422 ERR_MEAL_BELOW_20M",
    (mealDurationMins) => {
      const result = validateShiftBreakPolicy({
        shiftStartLocal: "08:00",
        shiftDurationMins: 540,
        ianaTimezone: "Asia/Manila",
        breakCategory: "MEAL",
        mealDurationMins,
        mealStartOffsetMins: 240,
        requestedIsPaid: true,
        actorGroup: "ORG_OWNER",
        sec7ExceptionReason: "NON_MANUAL_WORK",
      });

      expect(result.allowed).toBe(false);
      expect(result.httpStatus).toBe(422);
      expect(result.code).toBe("ERR_MEAL_BELOW_20M");
      expect(result.resolvedBreakType).toBeNull();
    }
  );

  it.each(["PEOPLE_MANAGER", "EMPLOYEE"] as const)(
    "blocks 30m unpaid meal for %s with 403 ERR_SHORTENED_MEAL_FORBIDDEN_ACTOR",
    (actorGroup) => {
      const result = validateShiftBreakPolicy({
        shiftStartLocal: "08:00",
        shiftDurationMins: 540,
        ianaTimezone: "Asia/Manila",
        breakCategory: "MEAL",
        mealDurationMins: 30,
        mealStartOffsetMins: 240,
        requestedIsPaid: false,
        actorGroup,
        sec7ExceptionReason: "CONTINUOUS_16H_OPS",
      });

      expect(result.allowed).toBe(false);
      expect(result.httpStatus).toBe(403);
      expect(result.code).toBe("ERR_SHORTENED_MEAL_FORBIDDEN_ACTOR");
    }
  );

  it("blocks 30m shortened meal for PEOPLE_ADMIN when Sec. 7 reason is missing", () => {
    const result = validateShiftBreakPolicy({
      shiftStartLocal: "08:00",
      shiftDurationMins: 540,
      ianaTimezone: "Asia/Manila",
      breakCategory: "MEAL",
      mealDurationMins: 30,
      mealStartOffsetMins: 240,
      requestedIsPaid: false,
      actorGroup: "PEOPLE_ADMIN",
      sec7ExceptionReason: "NONE",
    });

    expect(result.allowed).toBe(false);
    expect(result.httpStatus).toBe(422);
    expect(result.code).toBe("ERR_SHORTENED_MEAL_REASON_REQUIRED");
  });

  it.each([20, 30, 45, 59])(
    "coerces authorized %dm shortened meal to MEAL_SHORTENED_PAID (isPaid = true) even when unpaid is requested",
    (mealDurationMins) => {
      const result = validateShiftBreakPolicy({
        shiftStartLocal: "08:00",
        shiftDurationMins: 540,
        ianaTimezone: "Asia/Manila",
        breakCategory: "MEAL",
        mealDurationMins,
        mealStartOffsetMins: 240,
        requestedIsPaid: false,
        actorGroup: "PEOPLE_ADMIN",
        sec7ExceptionReason: "NON_MANUAL_WORK",
      });

      expect(result.allowed).toBe(true);
      expect(result.httpStatus).toBe(200);
      expect(result.code).toBe("VALID_SHORTENED_MEAL_PAID");
      expect(result.resolvedBreakType).toBe("MEAL_SHORTENED_PAID");
      expect(result.isPaid).toBe(true);
      expect(result.paidFlagCoerced).toBe(true);
    }
  );

  it.each([5, 10, 15, 20])(
    "locks %dm short rest break to SHORT_BREAK_PAID (isPaid = true) unconditionally",
    (shortBreakDurationMins) => {
      const result = validateShiftBreakPolicy({
        shiftStartLocal: "09:00",
        shiftDurationMins: 540,
        ianaTimezone: "Asia/Manila",
        breakCategory: "SHORT_BREAK",
        shortBreakDurationMins,
        requestedIsPaid: false,
        actorGroup: "PEOPLE_MANAGER",
      });

      expect(result.allowed).toBe(true);
      expect(result.httpStatus).toBe(200);
      expect(result.code).toBe("VALID_SHORT_BREAK_PAID");
      expect(result.resolvedBreakType).toBe("SHORT_BREAK_PAID");
      expect(result.isPaid).toBe(true);
      expect(result.paidFlagCoerced).toBe(true);
    }
  );

  it.each([0, 4, 21, 30])(
    "rejects out-of-range short break duration %dm with 422 ERR_SHORT_BREAK_RANGE",
    (shortBreakDurationMins) => {
      const result = validateShiftBreakPolicy({
        shiftStartLocal: "09:00",
        shiftDurationMins: 540,
        ianaTimezone: "Asia/Manila",
        breakCategory: "SHORT_BREAK",
        shortBreakDurationMins,
        actorGroup: "ORG_OWNER",
      });

      expect(result.allowed).toBe(false);
      expect(result.httpStatus).toBe(422);
      expect(result.code).toBe("ERR_SHORT_BREAK_RANGE");
    }
  );

  it("blocks meal start offset > 300m (5th-hour ceiling) and allows exact 300m boundary", () => {
    const blocked = validateShiftBreakPolicy({
      shiftStartLocal: "08:00",
      shiftDurationMins: 540,
      ianaTimezone: "Asia/Manila",
      breakCategory: "MEAL",
      mealDurationMins: 60,
      mealStartOffsetMins: 301,
      actorGroup: "ORG_OWNER",
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.httpStatus).toBe(422);
    expect(blocked.code).toBe("ERR_MEAL_OFFSET_OVER_300M");

    const boundaryOk = validateShiftBreakPolicy({
      shiftStartLocal: "08:00",
      shiftDurationMins: 540,
      ianaTimezone: "Asia/Manila",
      breakCategory: "MEAL",
      mealDurationMins: 60,
      mealStartOffsetMins: 300,
      actorGroup: "ORG_OWNER",
    });
    expect(boundaryOk.allowed).toBe(true);
    expect(boundaryOk.httpStatus).toBe(200);
    expect(boundaryOk.resolvedBreakType).toBe("MEAL_REGULAR_UNPAID");
    expect(boundaryOk.isPaid).toBe(false);
  });

  it("flags overbreak while unconditionally blocking automatic wage deductions (Art. 113)", () => {
    const result = validateShiftBreakPolicy({
      shiftStartLocal: "08:00",
      shiftDurationMins: 540,
      ianaTimezone: "Asia/Manila",
      breakCategory: "SHORT_BREAK",
      shortBreakDurationMins: 15,
      actorGroup: "EMPLOYEE",
      actualBreakElapsedMins: 23,
    });

    expect(result.overbreak.isOverbreak).toBe(true);
    expect(result.overbreak.overbreakMins).toBe(8);
    expect(result.overbreak.wageDeductionPermitted).toBe(false);
  });

  it("reclassifies interrupted non-duty-free meal as compensable under Pan American doctrine", () => {
    const interrupted = evaluateMealDutyFreeReclassification({
      shiftStartLocal: "21:00",
      shiftEndLocal: "06:00",
      ianaTimezone: "Asia/Manila",
      mealStartOffsetMins: 240,
      mealDurationMins: 60,
      mealIsPaidBySec7: false,
      brkIsDutyFree: false,
    });

    expect(interrupted.reclassifiedAsCompensable).toBe(true);
    expect(interrupted.reclassificationCode).toBe(
      "PAN_AMERICAN_COMPENSABLE_MEAL"
    );
    expect(interrupted.effectiveCompensableMins).toBe(540);
    expect(interrupted.nsd.netPayableNsdMins).toBe(480);
  });

  it("computes overnight 21:00–06:00 PHT NSD minutes excluding 60m unpaid meal (480m gross -> 420m net)", () => {
    const localSummary = computeNsdOverlap("21:00", 540, "Asia/Manila", {
      offsetMins: 240,
      durationMins: 60,
    });
    expect(localSummary.grossNsdOverlapMins).toBe(480);
    expect(localSummary.netPayableNsdMins).toBe(420);
    expect(localSummary.qualifiesForNsdPremium).toBe(true);

    // Real UTC instants: 2026-12-12 21:00 PHT (13:00Z) to 2026-12-13 06:00 PHT (22:00Z)
    // Unpaid meal: 01:00–02:00 PHT (17:00Z–18:00Z)
    const utcSummary = computeUtcNsdMinutes({
      clockInUtcIso: "2026-12-12T13:00:00Z",
      clockOutUtcIso: "2026-12-12T22:00:00Z",
      ianaTimezone: "Asia/Manila",
      unpaidMealWindowsUtc: [
        {
          startUtcIso: "2026-12-12T17:00:00Z",
          endUtcIso: "2026-12-12T18:00:00Z",
        },
      ],
    });
    expect(utcSummary.elapsedShiftMins).toBe(540);
    expect(utcSummary.grossNsdMins).toBe(480);
    expect(utcSummary.unpaidMealNsdOverlapMins).toBe(60);
    expect(utcSummary.netPayableNsdMins).toBe(420);
  });

  it("handles US DST spring-forward (2026-03-08 America/New_York) overnight NSD without phantom hour inflation", () => {
    // 2026-03-07 21:00 EST (02:00Z) -> 2026-03-08 06:00 EDT (10:00Z): 8 real elapsed hours (480m)
    // Local 02:00–02:59 is skipped; gross NSD = 22:00–23:59 (120) + 00:00–01:59 (120) + 03:00–05:59 (180) = 420m
    // Subtract 60m unpaid meal at 00:00–01:00 EST (05:00Z–06:00Z) -> 360m net payable NSD
    const springForward = computeUtcNsdMinutes({
      clockInUtcIso: "2026-03-08T02:00:00Z",
      clockOutUtcIso: "2026-03-08T10:00:00Z",
      ianaTimezone: "America/New_York",
      unpaidMealWindowsUtc: [
        {
          startUtcIso: "2026-03-08T05:00:00Z",
          endUtcIso: "2026-03-08T06:00:00Z",
        },
      ],
    });

    expect(springForward.elapsedShiftMins).toBe(480);
    expect(springForward.grossNsdMins).toBe(420);
    expect(springForward.unpaidMealNsdOverlapMins).toBe(60);
    expect(springForward.netPayableNsdMins).toBe(360);
  });

  it("handles US DST fall-back (2026-11-01 America/New_York) overnight NSD crediting the repeated 01:00 hour", () => {
    // 2026-10-31 21:00 EDT (01:00Z) -> 2026-11-01 06:00 EST (11:00Z): 10 real elapsed hours (600m)
    // Gross NSD = 540m (9 real hours in 22:00–06:00); minus 60m unpaid meal -> 480m net payable NSD
    const fallBack = computeUtcNsdMinutes({
      clockInUtcIso: "2026-11-01T01:00:00Z",
      clockOutUtcIso: "2026-11-01T11:00:00Z",
      ianaTimezone: "America/New_York",
      unpaidMealWindowsUtc: [
        {
          startUtcIso: "2026-11-01T04:00:00Z",
          endUtcIso: "2026-11-01T05:00:00Z",
        },
      ],
    });

    expect(fallBack.elapsedShiftMins).toBe(600);
    expect(fallBack.grossNsdMins).toBe(540);
    expect(fallBack.unpaidMealNsdOverlapMins).toBe(60);
    expect(fallBack.netPayableNsdMins).toBe(480);
  });

  it("ignores spoofed client clock fields and enforces authoritative server UTC timestamp", () => {
    const serverNow = new Date("2026-12-12T13:00:00.000Z");
    const resolved = resolveAuthoritativePunchTimestamp(
      {
        action: "CLOCK_IN",
        clientTimestamp: "2026-12-12T08:00:00.000Z",
        att_clock_in_at: "2026-12-11T22:00:00.000Z",
        clientOffsetMins: -600,
        deviceTime: 1700000000000,
      },
      serverNow
    );

    expect(resolved.authoritativeUtcIso).toBe("2026-12-12T13:00:00.000Z");
    expect(resolved.authoritativeEpochMs).toBe(serverNow.getTime());
    expect(resolved.ignoredClientClockFields).toEqual(
      expect.arrayContaining([
        "clientTimestamp",
        "att_clock_in_at",
        "clientOffsetMins",
        "deviceTime",
      ])
    );
  });
});

// =============================================================================
// SEC-08: Tier-2 SC A.M. No. 24-10-14-SC ENF Notarization Guardrail
// =============================================================================
describe("SEC-08: Tier-2 ENF Notarization Guardrail & PDF/A Archive Validation", () => {
  it("blocks native Tier-1 RA 8792 completion when tpl_requires_notarization = true (self-service & pre-boarding)", () => {
    const employeeActor = createActor({
      mem_id: "mem-emp-007",
      emp_id: "emp-staff-007",
      grp_code: "EMPLOYEE",
      capabilities: new Set(["self.vault.view_own"]),
    });

    const notarizedDoc = createDoc({
      doc_id: "doc-quitclaim-enf-01",
      doc_emp_id: "emp-staff-007",
      doc_title: "Notarized Release & Quitclaim",
      doc_type: "NOTARIZED_ENF",
      tpl_requires_esign: false,
      tpl_requires_notarization: true,
      esg_tier: "TIER_2_SC_ENF",
      doc_status: "PENDING",
      esg_certificate: null,
    });

    const selfEsignResult = validateTier1EsignSubmission({
      actor: employeeActor,
      doc: notarizedDoc,
      consentChecked: true,
      typedSignature: "Bea Navarro",
    });
    expect(selfEsignResult.ok).toBe(false);
    if (!selfEsignResult.ok) {
      expect(selfEsignResult.httpStatus).toBe(409);
      expect(selfEsignResult.code).toBe("409_REQUIRES_ENF_NOTARIZATION");
    }

    const preBoardingEnvelope: PreBoardingEsignEnvelope = {
      env_id: "env-enf-01",
      doc_id: "doc-quitclaim-enf-01",
      doc_ou_id: TEST_OU_OPS_ID,
      esg_id: "esg-enf-01",
      tpl_code: "PH-QUITCLAIM-ENF",
      tpl_version: "v1",
      title: "Notarized Release & Quitclaim",
      summary: "Requires SC-accredited Electronic Notarization Facility handoff.",
      doc_type: "NOTARIZED_ENF",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      tpl_requires_esign: false,
      tpl_requires_notarization: true,
      esg_tier: "TIER_2_SC_ENF",
      templateBody: "Body",
      renderedBody: null,
      ppl_locked_criteria_sha256: null,
      lockedCriteriaSnapshot: null,
      esg_certificate: null,
      esg_enf_accredited_providers: ["Twala", "QLegal", "NotarizeIT"],
    };

    const preBoardingEsignResult = validatePreBoardingEsign({
      envelope: preBoardingEnvelope,
      profileComplete: true,
      consentChecked: true,
      typedSignature: "Katrina Morales",
      signedAtIso: "2026-12-12T08:00:00Z",
    });
    expect(preBoardingEsignResult.ok).toBe(false);
    if (!preBoardingEsignResult.ok) {
      expect(preBoardingEsignResult.httpStatus).toBe(409);
      expect(preBoardingEsignResult.code).toBe("409_REQUIRES_ENF_NOTARIZATION");
    }
  });

  it("validates PDF/A filename, doc_notary_commission_no, and doc_edst_stamp_ref on ENF return archive", () => {
    const hrActor = createActor();
    const enfDoc = createDoc({
      doc_id: "doc-enf-001",
      doc_emp_id: "emp-staff-007",
      doc_ou_id: TEST_OU_OPS_ID,
      doc_type: "NOTARIZED_ENF",
      tpl_requires_notarization: true,
      doc_status: "PENDING",
    });

    const missingMeta = validateEnfReturnArchive({
      actor: hrActor,
      doc: enfDoc,
      provider: "Twala",
      notaryCommissionNo: "NC",
      edstStampRef: "",
      fileName: "quitclaim-notarized.pdf",
      orgUnits: TEST_ORG_UNITS,
    });
    expect(missingMeta.ok).toBe(false);
    if (!missingMeta.ok) {
      expect(missingMeta.httpStatus).toBe(422);
      expect(missingMeta.code).toBe("422_INVALID_ENF_METADATA");
    }

    const nonPdf = validateEnfReturnArchive({
      actor: hrActor,
      doc: enfDoc,
      provider: "Twala",
      notaryCommissionNo: "NC-2026-CEB-0418",
      edstStampRef: "EDST-2026-091842",
      fileName: "quitclaim-notarized.docx",
      orgUnits: TEST_ORG_UNITS,
    });
    expect(nonPdf.ok).toBe(false);
    if (!nonPdf.ok) {
      expect(nonPdf.httpStatus).toBe(422);
      expect(nonPdf.code).toBe("422_INVALID_PDFA_FILENAME");
    }

    const validArchive = validateEnfReturnArchive({
      actor: hrActor,
      doc: enfDoc,
      provider: "Twala",
      notaryCommissionNo: "nc-2026-ceb-0418",
      edstStampRef: "edst-2026-091842",
      renVideoRef: "REN-VID-2026-0091",
      fileName: "quitclaim-notarized-pdfa.pdf",
      orgUnits: TEST_ORG_UNITS,
    });
    expect(validArchive.ok).toBe(true);
    if (validArchive.ok) {
      expect(validArchive.httpStatus).toBe(200);
      expect(validArchive.normalizedCommissionNo).toBe("NC-2026-CEB-0418");
      expect(validArchive.normalizedEdstRef).toBe("EDST-2026-091842");
      expect(validArchive.normalizedFileName).toBe(
        "quitclaim-notarized-pdfa.pdf"
      );
    }
  });
});

// =============================================================================
// SEC-10: Upload Security (Magic Bytes, Size Limit, AV Scan Quarantine)
// =============================================================================
describe("SEC-10: Upload Security, Magic Bytes, Byte Cap & AV Quarantine", () => {
  const uploadSlot: Pick<
    PreBoardingChecklistSlot,
    | "slot_id"
    | "doc_id"
    | "title"
    | "status"
    | "tpl_requires_notarization"
    | "doc_is_health_spi"
  > = {
    slot_id: "slot-nbi-01",
    doc_id: "doc-nbi-01",
    title: "NBI Clearance",
    status: "PENDING",
    tpl_requires_notarization: false,
    doc_is_health_spi: false,
  };

  it("rejects .svg renamed to .png with 422_MAGIC_BYTE_MISMATCH", () => {
    const result = validatePreBoardingUpload({
      fileName: "clearance-photo.png",
      mimeType: "image/png",
      magicHeaderSignature: "<svg xmlns='http://www.w3.org/2000/svg'><script>",
      sizeBytes: 12_400,
      maxFileBytes: 5_242_880,
      documentSlot: uploadSlot,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.httpStatus).toBe(422);
      expect(result.code).toBe("422_MAGIC_BYTE_MISMATCH");
    }
  });

  it("rejects file exceeding ent_max_file_bytes with 413_FILE_TOO_LARGE", () => {
    const result = validatePreBoardingUpload({
      fileName: "clearance-scan.pdf",
      mimeType: "application/pdf",
      magicHeaderSignature: "%PDF-1.7",
      sizeBytes: 5_242_881,
      maxFileBytes: 5_242_880,
      documentSlot: uploadSlot,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.httpStatus).toBe(413);
      expect(result.code).toBe("413_FILE_TOO_LARGE");
    }
  });

  it("rejects INFECTED document with 422_AV_SCAN_NOT_CLEAN and emits zero download URL", () => {
    const hrActor = createActor();
    const infectedDoc = createDoc({
      doc_id: "doc-infected-01",
      doc_av_scan_status: "INFECTED",
      doc_status: "SUBMITTED",
      doc_file_name: "suspicious-scan.pdf",
    });

    const decision = evaluatePresignedGetAccess({
      actor: hrActor,
      doc: infectedDoc,
      orgUnits: TEST_ORG_UNITS,
      nowIsoUtc: "2026-12-12T08:00:00Z",
    });

    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.httpStatus).toBe(422);
      expect(decision.code).toBe("422_AV_SCAN_NOT_CLEAN");
      expect(decision.payload).toBeNull();
      expect("descriptor" in decision).toBe(false);
    }
  });
});

// =============================================================================
// SEC-12: Outbound SPI Minimization, SSRF Guard & Ably Channel Scope
// =============================================================================
describe("SEC-12: Outbound SPI Minimization, SSRF Guard & Realtime Channel Scope", () => {
  it("emits strictly 6 operational keys on IT provisioning DTO with zero SPI fields", () => {
    const leakyInput = {
      legalName: "Katrina Morales",
      jobTitle: "Operations Support Specialist",
      orgUnitName: "Operations Division",
      managerName: "Rafael Mendoza",
      startDate: "2027-01-05",
      proposedEmail: "katrina.morales@cebuwave.example",
      govIds: { sss: "SSS-00-0000000-0", tin: "TIN-000-000-000-000" },
      pemeStatus: "FIT_TO_WORK_WITH_NOTES",
      personalEmail: "katrina.morales@personal-mail.example",
    };

    const dto = buildSpiStrippedItProvisioningDto(leakyInput);
    expect(Object.keys(dto).sort()).toEqual([
      "jobTitle",
      "legalName",
      "managerName",
      "orgUnitName",
      "proposedEmail",
      "startDate",
    ]);
    const record = dto as unknown as Record<string, unknown>;
    expect(record.govIds).toBeUndefined();
    expect(record.pemeStatus).toBeUndefined();
    expect(record.personalEmail).toBeUndefined();

    const hire: WorkspacePreBoardingHire = {
      pre_emp_id: "emp-pre-001",
      pre_org_id: TEST_ORG_ID,
      emp_legal_full_name: "Katrina Morales",
      emp_job_title: "Operations Support Specialist",
      emp_personal_email: "katrina.morales@personal-mail.example",
      emp_corporate_email: null,
      emp_recovery_exit_email: null,
      emp_ou_id: TEST_OU_OPS_ID,
      emp_reports_to_emp_id: "emp-mgr-004",
      emp_checklist_tpl_id: "chk-ph-dole",
      emp_target_start_date: "2027-01-05",
      emp_lifecycle_status: "PRE_BOARDING",
      pre_day1_packet_status: "SIGNED_RA8792",
      pre_checklist_completed: 6,
      pre_checklist_total: 6,
      pre_it_ticket_id: null,
      pre_promoted_emp_id: null,
      pre_promoted_at_utc: null,
      pre_sessions_revoked_count: 0,
      pre_created_at_utc: "2026-12-01T08:00:00Z",
    };

    const employees: readonly AuthzEmployeeNode[] = [
      {
        emp_id: "emp-mgr-004",
        emp_code: "CW-004",
        emp_legal_full_name: "Rafael Mendoza",
        emp_ou_id: TEST_OU_OPS_ID,
        emp_reports_to_emp_id: null,
        emp_lifecycle_status: "ACTIVE",
        is_attendance_tracked: true,
      },
    ];

    const dispatch = validateItProvisioningDispatch({
      actor: createActor(),
      hire,
      proposedEmail: "katrina.morales@cebuwave.example",
      optionalWebhookUrl: "https://it-desk.cebuwave.example/webhooks/provision",
      orgUnits: TEST_ORG_UNITS,
      employees,
    });
    expect(dispatch.ok).toBe(true);
    if (dispatch.ok) {
      expect(Object.keys(dispatch.dto)).toHaveLength(6);
      const dispatchDtoRecord = dispatch.dto as unknown as Record<
        string,
        unknown
      >;
      expect(dispatchDtoRecord.personalEmail).toBeUndefined();
      expect(dispatchDtoRecord.govIds).toBeUndefined();
      expect(dispatchDtoRecord.pemeStatus).toBeUndefined();
    }

    // Presence webhook DTO also strips SPI
    const presenceDto = buildSpiStrippedPresenceDto(
      {
        eventType: "BREAK_STARTED",
        displayName: "Bea Navarro",
        presenceStatus: "ON_SHORT_BREAK",
        expectedReturnTime: "10:15",
        shiftDate: "2026-12-12",
        emittedAtUtc: "2026-12-12T02:00:00Z",
      },
      "Operations Division"
    );
    expect(Object.keys(presenceDto)).toHaveLength(7);
  });

  it("blocks HTTP, embedded credentials, and private/metadata/loopback IPs via SSRF guard", () => {
    const httpRes = validateWebhookEndpoint(
      "http://chat-relay.cebuwave.example/webhooks/ops"
    );
    expect(httpRes.ok).toBe(false);
    if (!httpRes.ok) expect(httpRes.code).toBe("WEBHOOK_HTTPS_REQUIRED");

    const credsRes = validateWebhookEndpoint(
      "https://bot:pass@chat-relay.cebuwave.example/webhooks/ops"
    );
    expect(credsRes.ok).toBe(false);
    if (!credsRes.ok) {
      expect(credsRes.code).toBe("WEBHOOK_CREDENTIALS_FORBIDDEN");
    }

    const ssrfTargets = [
      "https://127.0.0.1/hook",
      "https://10.0.0.8/hook",
      "https://172.16.4.12/hook",
      "https://192.168.1.50/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::1]/hook",
      "https://localhost/hook",
      "https://intranet/hook",
    ];
    for (const url of ssrfTargets) {
      const res = validateWebhookEndpoint(url);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("WEBHOOK_SSRF_BLOCKED");
    }

    const validRes = validateWebhookEndpoint(
      "https://chat-relay.cebuwave.example/webhooks/ops-floor"
    );
    expect(validRes.ok).toBe(true);
  });

  it("enforces Ably org:<orgId>:ou:<ouId>:presence channel scope and DB_POLLING_30S fallback", () => {
    const channel = buildScopedPresenceChannel(TEST_ORG_ID, TEST_OU_OPS_ID);
    expect(channel).toBe(`org:${TEST_ORG_ID}:ou:${TEST_OU_OPS_ID}:presence`);

    const allowed = validateScopedPresenceChannel({
      channel,
      expectedOrgId: TEST_ORG_ID,
      allowedOuIds: [TEST_OU_OPS_ID],
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.capabilities).toEqual(["subscribe", "presence"]);
    }

    const wildcard = validateScopedPresenceChannel({
      channel: `org:${TEST_ORG_ID}:ou:*:presence`,
      expectedOrgId: TEST_ORG_ID,
      allowedOuIds: [TEST_OU_OPS_ID],
    });
    expect(wildcard.ok).toBe(false);
    if (!wildcard.ok) expect(wildcard.code).toBe("422_INVALID_CHANNEL_FORMAT");

    const crossTenant = validateScopedPresenceChannel({
      channel: `org:${TEST_OTHER_ORG_ID}:ou:${TEST_OU_OPS_ID}:presence`,
      expectedOrgId: TEST_ORG_ID,
      allowedOuIds: [TEST_OU_OPS_ID],
    });
    expect(crossTenant.ok).toBe(false);
    if (!crossTenant.ok) expect(crossTenant.code).toBe("403_CROSS_TENANT_CHANNEL");

    const outOfOu = validateScopedPresenceChannel({
      channel: `org:${TEST_ORG_ID}:ou:${TEST_OU_FIN_ID}:presence`,
      expectedOrgId: TEST_ORG_ID,
      allowedOuIds: [TEST_OU_OPS_ID],
    });
    expect(outOfOu.ok).toBe(false);
    if (!outOfOu.ok) expect(outOfOu.code).toBe("403_OUT_OF_OU_CHANNEL");

    const capMap = buildAblyTokenCapabilityMap(TEST_ORG_ID, [TEST_OU_OPS_ID]);
    expect(capMap[channel]).toEqual(["subscribe", "presence"]);

    const pollingFallback = resolveRealtimeTransportMode({
      realtimeProvider: "polling",
      ablyApiKey: "",
    });
    expect(pollingFallback.mode).toBe("DB_POLLING_30S");
    expect(pollingFallback.pollIntervalMs).toBe(30_000);
  });
});

// =============================================================================
// SEC-13: 4-Tier Retention, Legal Hold, Presign Anomaly Burst & Zero-Incident DBNMS
// =============================================================================
describe("SEC-13: 4-Tier Statutory Retention, Legal Hold, Anomaly & Zero-Incident ASIR", () => {
  it("enforces Year-4 disposal of CIVIL_CONTRACT_4Y, Year-5 retention of TAX_BIR_5Y, and Year-20 retention of SSS_CONTRIBUTION_20Y", () => {
    const separatedAt = "2022-06-15";
    const year4EvalDate = "2026-12-12";
    const hrActor = createActor();

    const civilUntil = computeStatutoryRetentionUntil(
      "CIVIL_CONTRACT_4Y",
      separatedAt
    );
    const taxUntil = computeStatutoryRetentionUntil("TAX_BIR_5Y", separatedAt);
    const sssUntil = computeStatutoryRetentionUntil(
      "SSS_CONTRIBUTION_20Y",
      separatedAt
    );

    expect(civilUntil).toBe("2026-06-15");
    expect(taxUntil).toBe("2027-12-31");
    expect(sssUntil).toBe("2042-06-15");

    const civilDisposal = validateDocumentDisposal({
      actor: hrActor,
      doc: createDoc({
        doc_id: "doc-civil-4y",
        doc_retention_class: "CIVIL_CONTRACT_4Y",
        doc_retention_until: civilUntil,
        doc_legal_hold: false,
      }),
      confirmationChecked: true,
      orgUnits: TEST_ORG_UNITS,
      referenceDateIso: year4EvalDate,
    });
    expect(civilDisposal.ok).toBe(true);

    const taxDisposal = validateDocumentDisposal({
      actor: hrActor,
      doc: createDoc({
        doc_id: "doc-tax-5y",
        doc_retention_class: "TAX_BIR_5Y",
        doc_retention_until: taxUntil,
        doc_legal_hold: false,
      }),
      confirmationChecked: true,
      orgUnits: TEST_ORG_UNITS,
      referenceDateIso: year4EvalDate,
    });
    expect(taxDisposal.ok).toBe(false);
    if (!taxDisposal.ok) {
      expect(taxDisposal.httpStatus).toBe(409);
      expect(taxDisposal.code).toBe("409_RETENTION_PERIOD_ACTIVE");
    }

    const sssDisposal = validateDocumentDisposal({
      actor: hrActor,
      doc: createDoc({
        doc_id: "doc-sss-20y",
        doc_retention_class: "SSS_CONTRIBUTION_20Y",
        doc_retention_until: sssUntil,
        doc_legal_hold: false,
      }),
      confirmationChecked: true,
      orgUnits: TEST_ORG_UNITS,
      referenceDateIso: "2035-01-01",
    });
    expect(sssDisposal.ok).toBe(false);
    if (!sssDisposal.ok) {
      expect(sssDisposal.httpStatus).toBe(409);
      expect(sssDisposal.code).toBe("409_RETENTION_PERIOD_ACTIVE");
    }
  });

  it("halts disposal of expired documents with 409_LEGAL_HOLD_ACTIVE when doc_legal_hold = true", () => {
    const result = validateDocumentDisposal({
      actor: createActor(),
      doc: createDoc({
        doc_id: "doc-held-01",
        doc_retention_class: "CIVIL_CONTRACT_4Y",
        doc_retention_until: "2024-01-01",
        doc_legal_hold: true,
        doc_legal_hold_reason: "NLRC Docket No. RAB-VII-2026-0118 preservation order",
      }),
      confirmationChecked: true,
      orgUnits: TEST_ORG_UNITS,
      referenceDateIso: "2026-12-12",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.httpStatus).toBe(409);
      expect(result.code).toBe("409_LEGAL_HOLD_ACTIVE");
    }
  });

  it("detects >25 rapid DOC_PRESIGN_GET anomaly burst and deduplicates repeated hits", () => {
    const baseMs = Date.parse("2026-12-12T08:00:00.000Z");
    const makeEvents = (count: number): VaultPresignGetEvent[] =>
      Array.from({ length: count }, (_, idx) => {
        const ts = baseMs + idx * 10_000;
        return {
          evt_id: `evt-${idx + 1}`,
          actor_mem_id: "mem-hrbp-003",
          doc_id: `doc-${idx + 1}`,
          timestamp_ms: ts,
          created_at_utc: new Date(ts).toISOString(),
        };
      });

    const atThreshold = evaluatePresignGetAnomaly({
      presignEvents: makeEvents(25),
      actorUserId: "mem-hrbp-003",
      referenceTimestampMs: baseMs + 25 * 10_000,
    });
    expect(atThreshold.isAnomaly).toBe(false);
    expect(atThreshold.alertCode).toBeNull();

    const burst26 = evaluatePresignGetAnomaly({
      presignEvents: makeEvents(26),
      actorUserId: "mem-hrbp-003",
      referenceTimestampMs: baseMs + 26 * 10_000,
      actorDisplayName: "Marco Villanueva",
    });
    expect(burst26.isAnomaly).toBe(true);
    expect(burst26.alertCode).toBe("VAULT_PRESIGN_BURST_ANOMALY");
    expect(burst26.proposedIncident?.inc_status).toBe("TRIAGE");
    expect(burst26.proposedOutboxAlert?.obx_sla_minutes).toBe(15);

    // 27th rapid GET deduplicates into the existing TRIAGE incident
    const burst27 = evaluatePresignGetAnomaly({
      presignEvents: makeEvents(27),
      actorUserId: "mem-hrbp-003",
      referenceTimestampMs: baseMs + 27 * 10_000,
      existingIncidents: burst26.proposedIncident
        ? [burst26.proposedIncident]
        : [],
    });
    expect(burst27.isAnomaly).toBe(true);
    expect(burst27.deduplicatedIncidentId).toBe(
      burst26.proposedIncident?.inc_id
    );
  });

  it("emits a valid Zero-Incident ASIR DBNMS packet when 0 incidents occurred", () => {
    const packet = buildDbnmsAsirPacket({
      year: 2026,
      incidents: [],
      orgName: "CebuWave Operations Inc.",
      dpoName: "Camille Soriano",
      generatedAtIso: "2027-01-15T08:00:00Z",
    });

    expect(packet.isZeroIncidentDeclaration).toBe(true);
    expect(packet.totalIncidents).toBe(0);
    expect(packet.notifiableBreachCount).toBe(0);
    expect(packet.filing_deadline_iso).toBe("2027-03-31");
    expect(packet.manifestSha256).toMatch(/^sha256:[0-9a-f]{8}…[0-9a-f]{4}$/);
    expect(packet.declarationStatement).toContain("Zero-Incident ASIR");
    expect(packet.declarationStatement).toContain("NPC Advisory No. 2026-03");
  });
});

// =============================================================================
// SEC-14: Billing HMAC Verification, Event Idempotency & Entitlement Quotas
// =============================================================================
describe("SEC-14: Billing HMAC-SHA256, Provider Event Idempotency & Entitlement Caps", () => {
  const testSigningKey = "test-hmac-0000000000000000000000";

  it("verifies HitPay & Paddle HMAC-SHA256 in constant time and rejects invalid signatures", () => {
    const body = JSON.stringify({
      event_id: "evt_hitpay_001",
      status: "completed",
      amount: "4500.00",
    });
    const validHitpaySig = computeBillingWebhookHmac(body, testSigningKey);

    const okHitpay = verifyBillingWebhookSignature({
      provider: "HITPAY",
      rawBody: body,
      signatureHeader: validHitpaySig,
      secret: testSigningKey,
    });
    expect(okHitpay.ok).toBe(true);

    // Tampered payload rejected
    const tamperedHitpay = verifyBillingWebhookSignature({
      provider: "HITPAY",
      rawBody: body.replace("4500.00", "1.00"),
      signatureHeader: validHitpaySig,
      secret: testSigningKey,
    });
    expect(tamperedHitpay.ok).toBe(false);
    if (!tamperedHitpay.ok) {
      expect(tamperedHitpay.httpStatus).toBe(401);
      expect(tamperedHitpay.code).toBe("401_INVALID_WEBHOOK_SIGNATURE");
    }

    // Mismatched length / malformed hex rejected safely
    const malformed = verifyBillingWebhookSignature({
      provider: "HITPAY",
      rawBody: body,
      signatureHeader: "not-a-valid-hex-digest",
      secret: testSigningKey,
    });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.httpStatus).toBe(401);
      expect(malformed.code).toBe("401_INVALID_WEBHOOK_SIGNATURE");
    }

    // Paddle ts=<unix>;h1=<hmac> format
    const ts = "1765500000";
    const paddleSig = `ts=${ts};h1=${computeBillingWebhookHmac(`${ts}:${body}`, testSigningKey)}`;
    const okPaddle = verifyBillingWebhookSignature({
      provider: "PADDLE",
      rawBody: body,
      signatureHeader: paddleSig,
      secret: testSigningKey,
    });
    expect(okPaddle.ok).toBe(true);

    // Placeholder secret rejected fail-closed
    const placeholder = verifyBillingWebhookSignature({
      provider: "HITPAY",
      rawBody: body,
      signatureHeader: validHitpaySig,
      secret: "change_me_local_secret",
    });
    expect(placeholder.ok).toBe(false);
    if (!placeholder.ok) {
      expect(placeholder.httpStatus).toBe(500);
      expect(placeholder.code).toBe("500_WEBHOOK_SECRET_NOT_CONFIGURED");
    }
  });

  it("enforces duplicate provider_event_id idempotency cleanly", () => {
    const processed = new Set<string>();

    const first = evaluateWebhookEventIdempotency({
      provider: "HITPAY",
      providerEventId: "evt_sub_001",
      processedEventKeys: processed,
    });
    expect(first.duplicate).toBe(false);
    expect(first.action).toBe("PROCESS");

    processed.add(first.idempotencyKey);

    const replay = evaluateWebhookEventIdempotency({
      provider: "HITPAY",
      providerEventId: "evt_sub_001",
      processedEventKeys: processed,
    });
    expect(replay.duplicate).toBe(true);
    expect(replay.action).toBe("NO_OP_IDEMPOTENT");
    expect(replay.httpStatus).toBe(200);
  });

  it("enforces trial caps (15 employees / 50 outbound emails) purely from organization_entitlements", () => {
    const trialEntitlements = {
      entStatus: "TRIAL_ACTIVE" as const,
      entMaxActiveEmployees: 15,
      entMaxOutboundEmails: 50,
      entMaxFileBytes: 5_242_880,
    };

    const withinCap = evaluateEntitlementQuota(
      trialEntitlements,
      { activeEmployees: 14, outboundEmailsSent: 49 },
      { addEmployees: 1, addOutboundEmails: 1 }
    );
    expect(withinCap.allowed).toBe(true);
    if (withinCap.allowed) {
      expect(withinCap.remainingSeats).toBe(0);
      expect(withinCap.remainingOutboundEmails).toBe(0);
    }

    const seatCapExceeded = evaluateEntitlementQuota(
      trialEntitlements,
      { activeEmployees: 15, outboundEmailsSent: 10 },
      { addEmployees: 1 }
    );
    expect(seatCapExceeded.allowed).toBe(false);
    if (!seatCapExceeded.allowed) {
      expect(seatCapExceeded.httpStatus).toBe(409);
      expect(seatCapExceeded.code).toBe("409_ENTITLEMENT_SEAT_CAP_REACHED");
    }

    const emailQuotaExceeded = evaluateEntitlementQuota(
      trialEntitlements,
      { activeEmployees: 10, outboundEmailsSent: 50 },
      { addOutboundEmails: 1 }
    );
    expect(emailQuotaExceeded.allowed).toBe(false);
    if (!emailQuotaExceeded.allowed) {
      expect(emailQuotaExceeded.httpStatus).toBe(429);
      expect(emailQuotaExceeded.code).toBe("429_OUTBOX_EMAIL_QUOTA_EXCEEDED");
      expect(emailQuotaExceeded.outboxStatus).toBe("QUOTA_EXCEEDED");
    }
  });
});
