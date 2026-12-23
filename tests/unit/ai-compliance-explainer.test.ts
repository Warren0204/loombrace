import { describe, expect, it } from "vitest";
import {
  createExternalZdrExplainerForConfig,
  runComplianceGuardrailExplainer,
} from "@/lib/providers/ai";
import {
  AI_GUARDRAIL_DOMAINS,
  assertComplianceExplainerEligible,
  buildDeterministicGuardrailExplanation,
  COMPLIANCE_LEGAL_DISCLAIMER,
  ComplianceExplainerError,
  containsHealthSpiClinicalPayload,
  GUARDRAIL_EXPLAINER_CATALOG,
  isGuardrailAllowedForPeopleManager,
  sanitizeGuardrailExplanationPayload,
  scrubPiiAndStatutoryIds,
  type TenantExplainerPolicyContext,
} from "@/lib/workspace/ai-compliance-explainer";

const SAMPLE_TENANT_POLICY: TenantExplainerPolicyContext = {
  orgJurisdiction: "PH",
  orgDefaultTimezone: "Asia/Manila",
  orgEmailPolicy: "CORPORATE_DOMAIN_ONLY",
  shiftPolicyName: "Night BPO Support (22:00-07:00)",
  mealMinMins: 45,
  mealMaxOffsetMins: 270,
  shortBreakMins: 15,
  shortBreakCount: 2,
  shiftPromptMode: "STRICT",
};

describe("Pure Compliance Guardrail Explainer Engine (ai-compliance-explainer)", () => {
  describe("assertComplianceExplainerEligible", () => {
    it("rejects when org_ai_features_enabled is false (403_AI_FEATURES_DISABLED)", () => {
      try {
        assertComplianceExplainerEligible({
          orgAiFeaturesEnabled: false,
          hasActivePia: false,
          piaEnabledScopes: [],
          domain: "ATTENDANCE_BREAK",
          guardrailCode: "ART85_MEAL_FLOOR_60M",
        });
        expect.unreachable("Expected ComplianceExplainerError");
      } catch (err) {
        expect(err).toBeInstanceOf(ComplianceExplainerError);
        expect((err as ComplianceExplainerError).httpStatus).toBe(403);
        expect((err as ComplianceExplainerError).code).toBe(
          "403_AI_FEATURES_DISABLED"
        );
      }
    });

    it("rejects when no active PIA exists (403_AI_PIA_REQUIRED)", () => {
      try {
        assertComplianceExplainerEligible({
          orgAiFeaturesEnabled: true,
          hasActivePia: false,
          piaEnabledScopes: ["COMPLIANCE_EXPLAINER"],
          domain: "PROBATION",
          guardrailCode: "ART296_PROBATION_180D_CEILING",
        });
        expect.unreachable("Expected ComplianceExplainerError");
      } catch (err) {
        expect(err).toBeInstanceOf(ComplianceExplainerError);
        expect((err as ComplianceExplainerError).code).toBe(
          "403_AI_PIA_REQUIRED"
        );
      }
    });

    it("rejects when active PIA covers only DOC_OCR_BLUR (403_AI_PIA_SCOPE_REQUIRED)", () => {
      try {
        assertComplianceExplainerEligible({
          orgAiFeaturesEnabled: true,
          hasActivePia: true,
          piaEnabledScopes: ["DOC_OCR_BLUR"],
          domain: "VAULT_RETENTION",
          guardrailCode: "LABOR_DOLE_3Y",
        });
        expect.unreachable("Expected ComplianceExplainerError");
      } catch (err) {
        expect(err).toBeInstanceOf(ComplianceExplainerError);
        expect((err as ComplianceExplainerError).httpStatus).toBe(403);
        expect((err as ComplianceExplainerError).code).toBe(
          "403_AI_PIA_SCOPE_REQUIRED"
        );
      }
    });

    it("blocks clinical PEME / diagnostic payloads while permitting privacy access rule explanations", () => {
      // Clinical payload inside questionNote -> blocked 403_AI_HEALTH_SPI_FORBIDDEN
      for (const clinicalNote of [
        "Employee chest x-ray shows PTB findings — can we share with manager?",
        "Urinalysis and CBC lab results came back abnormal.",
        "HBsAg positive medical result in PEME attachment.",
        "Candidate had diagnosis ICD-10 J18.9 and unfit to work finding.",
        "Drug test and pregnancy test medical certificate result.",
      ]) {
        expect(containsHealthSpiClinicalPayload(clinicalNote)).toBe(true);
        try {
          assertComplianceExplainerEligible({
            orgAiFeaturesEnabled: true,
            hasActivePia: true,
            piaEnabledScopes: ["COMPLIANCE_EXPLAINER"],
            domain: "VAULT_RETENTION",
            guardrailCode: "403_PEME_HEALTH_SPI_WALL",
            questionNote: clinicalNote,
          });
          expect.unreachable(`Should have blocked: ${clinicalNote}`);
        } catch (err) {
          expect(err).toBeInstanceOf(ComplianceExplainerError);
          expect((err as ComplianceExplainerError).code).toBe(
            "403_AI_HEALTH_SPI_FORBIDDEN"
          );
        }
      }

      // Raw HEALTH_PEME code -> blocked
      expect(() =>
        assertComplianceExplainerEligible({
          orgAiFeaturesEnabled: true,
          hasActivePia: true,
          piaEnabledScopes: ["COMPLIANCE_EXPLAINER"],
          domain: "VAULT_RETENTION",
          guardrailCode: "HEALTH_PEME",
        })
      ).toThrowError(/403_AI_HEALTH_SPI_FORBIDDEN/);

      // Privacy access boundary rule itself with zero clinical data -> permitted!
      expect(() =>
        assertComplianceExplainerEligible({
          orgAiFeaturesEnabled: true,
          hasActivePia: true,
          piaEnabledScopes: ["COMPLIANCE_EXPLAINER"],
          domain: "VAULT_RETENTION",
          guardrailCode: "403_PEME_HEALTH_SPI_WALL",
          questionNote:
            "Why are People Managers blocked from opening PEME files on Team Floor?",
        })
      ).not.toThrow();
    });
  });

  describe("PEOPLE_MANAGER domain & code gating", () => {
    it("allows team operational domains and PEME privacy rule, blocks admin-only domains", () => {
      expect(
        isGuardrailAllowedForPeopleManager(
          "ATTENDANCE_BREAK",
          "403_SEC7_HR_ONLY"
        )
      ).toBe(true);
      expect(
        isGuardrailAllowedForPeopleManager(
          "PROBATION",
          "ART296_PROBATION_180D_CEILING"
        )
      ).toBe(true);
      expect(
        isGuardrailAllowedForPeopleManager(
          "OFFBOARDING_PAYROLL",
          "DOLE_LA_06_20_FINAL_PAY_COE"
        )
      ).toBe(true);
      expect(
        isGuardrailAllowedForPeopleManager(
          "ACCESS_RBAC",
          "403_OUT_OF_REPORTING_TREE"
        )
      ).toBe(true);
      expect(
        isGuardrailAllowedForPeopleManager(
          "VAULT_RETENTION",
          "403_PEME_HEALTH_SPI_WALL"
        )
      ).toBe(true);
      expect(
        isGuardrailAllowedForPeopleManager(
          "VAULT_RETENTION",
          "403_AI_HEALTH_SPI_FORBIDDEN"
        )
      ).toBe(true);

      // Strictly blocked for PEOPLE_MANAGER
      expect(
        isGuardrailAllowedForPeopleManager(
          "VAULT_RETENTION",
          "409_LEGAL_HOLD_ACTIVE"
        )
      ).toBe(false);
      expect(
        isGuardrailAllowedForPeopleManager(
          "ESIGN_NOTARIZATION",
          "409_REQUIRES_ENF_NOTARIZATION"
        )
      ).toBe(false);
      expect(
        isGuardrailAllowedForPeopleManager(
          "PRIVACY_BREACH",
          "NPC_CIRC_16_03_72H_BREACH"
        )
      ).toBe(false);
    });
  });

  describe("All 7 statutory domains, tenant policy interpolation & disclaimer", () => {
    it("covers every domain with grounded citations, tenant policy interpolation, and exact legal disclaimer", () => {
      for (const domain of AI_GUARDRAIL_DOMAINS) {
        const entry = GUARDRAIL_EXPLAINER_CATALOG.find(
          (item) => item.domain === domain
        );
        expect(entry, `Missing catalog entry for domain ${domain}`).toBeDefined();

        const res = buildDeterministicGuardrailExplanation({
          domain,
          guardrailCode: entry!.code,
          tenantPolicyContext: SAMPLE_TENANT_POLICY,
        });

        expect(res.contextFingerprint).toMatch(/^[a-f0-9]{64}$/);
        expect(res.explanation.legalDisclaimer).toBe(
          COMPLIANCE_LEGAL_DISCLAIMER
        );
        expect(res.explanation.zeroRawPiiGuarantee).toBe(true);
        expect(res.explanation.statutoryCitations.length).toBeGreaterThan(0);
        expect(res.explanation.tenantPolicyGrounding.length).toBeGreaterThan(0);
        expect(res.explanation.compliantNextSteps.length).toBeGreaterThan(0);
        expect(res.explanation.escalationNote.length).toBeGreaterThan(0);
      }

      const attendance = buildDeterministicGuardrailExplanation({
        domain: "ATTENDANCE_BREAK",
        guardrailCode: "ART85_MEAL_FLOOR_60M",
        tenantPolicyContext: SAMPLE_TENANT_POLICY,
      });
      expect(attendance.explanation.plainLanguageSummary).toContain("45-minute");
      expect(attendance.explanation.plainLanguageSummary).toContain("270-minute");
      expect(attendance.explanation.plainLanguageSummary).toContain(
        "Night BPO Support (22:00-07:00)"
      );
      expect(
        attendance.explanation.statutoryCitations.some((c) =>
          c.reference.includes("Pan American")
        )
      ).toBe(true);
      expect(
        attendance.explanation.statutoryCitations.some((c) =>
          c.reference.includes("Sime Darby")
        )
      ).toBe(true);

      const access = buildDeterministicGuardrailExplanation({
        domain: "ACCESS_RBAC",
        guardrailCode: "403_AAL2_MFA_REQUIRED",
        tenantPolicyContext: SAMPLE_TENANT_POLICY,
      });
      expect(access.explanation.plainLanguageSummary).toContain(
        "CORPORATE_DOMAIN_ONLY"
      );
    });
  });

  describe("Deep PII & statutory ID scrubbing", () => {
    it("masks SSS, TIN, PhilHealth, Pag-IBIG, emails, and phones while preserving statutory citations", () => {
      const dirty =
        "Under RA 10173 and DO 238-23 (SC A.M. No. 24-10-14-SC, 22:00-06:00), staff SSS 34-1234567-8, TIN 123-456-789-000, PhilHealth 12-345678901-2, Pag-IBIG 1212-3434-5656, email juan.delacruz@cebuwave.example, mobile +63 917 555 0199 / 0918-555-0123 / (02) 8555-0199 asked about meal breaks.";
      const cleaned = scrubPiiAndStatutoryIds(dirty);

      expect(cleaned).not.toContain("34-1234567-8");
      expect(cleaned).not.toContain("123-456-789-000");
      expect(cleaned).not.toContain("12-345678901-2");
      expect(cleaned).not.toContain("1212-3434-5656");
      expect(cleaned).not.toContain("juan.delacruz@cebuwave.example");
      expect(cleaned).not.toContain("917 555 0199");
      expect(cleaned).not.toContain("0918-555-0123");
      expect(cleaned).not.toContain("8555-0199");

      expect(cleaned).toContain("[REDACTED_SSS]");
      expect(cleaned).toContain("[REDACTED_TIN]");
      expect(cleaned).toContain("[REDACTED_PHILHEALTH]");
      expect(cleaned).toContain("[REDACTED_PAGIBIG]");
      expect(cleaned).toContain("[REDACTED_EMAIL]");
      expect(cleaned).toContain("[REDACTED_PHONE]");

      // Statutory citations remain readable and intact
      expect(cleaned).toContain("RA 10173");
      expect(cleaned).toContain("DO 238-23");
      expect(cleaned).toContain("24-10-14-SC");
      expect(cleaned).toContain("22:00-06:00");

      const sanitizedPayload = sanitizeGuardrailExplanationPayload({
        domain: "PRIVACY_BREACH",
        guardrailCode: "NPC_CIRC_16_03_72H_BREACH",
        guardrailTitle: "Test Title",
        plainLanguageSummary: dirty,
        whyBlockedOrFlagged: "Contact privacy@company.example or 0917-555-0123",
        statutoryCitations: [
          { reference: "RA 10173", summary: "SSS 34-1234567-8 protected." },
        ],
        tenantPolicyGrounding: [
          { label: "Email", value: "alice@example.org" },
        ],
        compliantNextSteps: ["Call +63 917 555 0199 never."],
        sanitizedQuestionNote: dirty,
        legalDisclaimer: "TAMPERED DISCLAIMER",
        escalationNote: "Email legal@corp.example",
        zeroRawPiiGuarantee: true,
      });

      expect(sanitizedPayload.legalDisclaimer).toBe(
        COMPLIANCE_LEGAL_DISCLAIMER
      );
      const serialized = JSON.stringify(sanitizedPayload);
      expect(serialized).not.toContain("34-1234567-8");
      expect(serialized).not.toContain("juan.delacruz@cebuwave.example");
      expect(serialized).not.toContain("alice@example.org");
      expect(serialized).not.toContain("legal@corp.example");
      expect(serialized).not.toContain("0917-555-0123");
    });
  });

  describe("Provider selection & external_zdr SSRF defense", () => {
    it("runs deterministic provider locally with zero egress", async () => {
      const res = await runComplianceGuardrailExplainer(
        {
          domain: "PROBATION",
          guardrailCode: "422_MARIWASA_BILATERAL_REQUIRED",
          questionNote:
            "Email hr@cebuwave.example asked about extending probation before expiry.",
          tenantPolicyContext: SAMPLE_TENANT_POLICY,
        },
        "deterministic"
      );

      expect(res.providerMode).toBe("deterministic");
      expect(res.explanation.legalDisclaimer).toBe(COMPLIANCE_LEGAL_DISCLAIMER);
      expect(res.sanitizedQuestionNote).not.toContain("hr@cebuwave.example");
      expect(res.sanitizedQuestionNote).toContain("[REDACTED_EMAIL]");
    });

    it("rejects SSRF-unsafe external_zdr endpoints (HTTP, loopback, RFC1918, metadata, embedded creds)", () => {
      for (const badUrl of [
        "http://ai.provider.example/explain",
        "https://127.0.0.1/explain",
        "https://localhost:8443/explain",
        "https://169.254.169.254/latest/meta-data/",
        "https://10.0.0.15/internal",
        "https://192.168.1.50/explain",
        "https://user:pass@ai.provider.example/explain",
      ]) {
        expect(() =>
          createExternalZdrExplainerForConfig({
            endpoint: badUrl,
            apiKey: "valid-synthetic-test-key",
            model: "zdr-explainer-v1",
          })
        ).toThrowError(/422_AI_ENDPOINT/);
      }
    });
  });
});
