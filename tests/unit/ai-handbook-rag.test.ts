import { afterEach, describe, expect, it, vi } from "vitest";
import { createExternalZdrHandbookRagForConfig } from "@/lib/providers/ai";
import {
  answerHandbookQuestionDeterministic,
  chunkHandbookMarkdown,
  detectHandbookHealthSpiContent,
  detectPersonalEmployeeLookupQuery,
  HANDBOOK_RAG_DISCLAIMER,
  HandbookRagError,
  isOuAncestorOrSame,
  isOuWithinSubtree,
  normalizeOuMaterializedPath,
  resolveEligibleAudiencesForRole,
  type HandbookCandidateChunk,
} from "@/lib/workspace/ai-handbook-rag";

const SAMPLE_HANDBOOK_MD = `
# CebuWave Employee Handbook

## Service Incentive Leave
Eligible employees who have rendered at least one year of service receive five days of paid Service Incentive Leave (SIL) annually under Philippine Labor Code Art. 95.

## Shift Hours and Meal Breaks
Regular shifts include a 60-minute duty-free unpaid meal break before the fifth continuous hour of work. Short rest breaks between 5 and 20 minutes are paid working time under Omnibus Rules Book III Rule I Sec. 7. Night Shift Differential (NSD) applies between 22:00 and 06:00 local time.

## Remote Work and VPN Security
Employees approved for remote or hybrid work must lock unattended screens and connect via company VPN on public Wi-Fi networks.

## Data Privacy and Contact Hygiene
Contact HR at alice.hr@cebuwave.example or +63 917 555 0199 with SSS 34-1234567-8 for manual ID questions — these details must be scrubbed before indexing.
`;

function toCandidates(
  markdown: string,
  ahdId = "doc-1",
  ahdTitle = "CebuWave Employee Handbook"
): HandbookCandidateChunk[] {
  const chunked = chunkHandbookMarkdown(markdown);
  return chunked.chunks.map((c) => ({
    ahdId,
    ahdTitle,
    ahdVersionLabel: "v1.0",
    ahdCategory: "EMPLOYEE_HANDBOOK",
    ahcId: `${ahdId}-chunk-${c.chunkIndex}`,
    chunkIndex: c.chunkIndex,
    sectionHeading: c.sectionHeading,
    contentText: c.contentText,
    contentSha256: c.contentSha256,
    tokenCount: c.tokenCount,
    keywords: c.keywords,
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Employee Handbook RAG pure engine", () => {
  it("chunks markdown deterministically with stable SHA-256 digests and scrubs PII", () => {
    const first = chunkHandbookMarkdown(SAMPLE_HANDBOOK_MD);
    const second = chunkHandbookMarkdown(SAMPLE_HANDBOOK_MD);

    expect(first.contentSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.contentSha256).toBe(second.contentSha256);
    expect(first.chunks.length).toBeGreaterThanOrEqual(4);
    expect(first.chunks).toEqual(second.chunks);

    const joined = first.chunks.map((c) => c.contentText).join(" ");
    expect(joined).not.toContain("alice.hr@cebuwave.example");
    expect(joined).not.toContain("34-1234567-8");
    expect(joined).not.toContain("+63 917 555 0199");
    expect(joined).toContain("[REDACTED_EMAIL]");
    expect(joined).toContain("[REDACTED_SSS]");
    expect(joined).toContain("[REDACTED_PHONE]");
  });

  it("rejects empty markdown", () => {
    expect(() => chunkHandbookMarkdown("   \n\n  ")).toThrowError(
      HandbookRagError
    );
  });

  it("normalizes ou_materialized_path and blocks sibling prefix leakage", () => {
    expect(normalizeOuMaterializedPath("/hq/ops")).toBe("/hq/ops/");
    expect(normalizeOuMaterializedPath("hq//ops")).toBe("/hq/ops/");

    expect(isOuAncestorOrSame("/hq/", "/hq/ops/")).toBe(true);
    expect(isOuAncestorOrSame("/hq/ops", "/hq/ops/support")).toBe(true);
    expect(isOuAncestorOrSame("/hq/ops/", "/hq/ops-2/")).toBe(false);
    expect(isOuWithinSubtree("/hq/ops-2/", "/hq/ops/")).toBe(false);
    expect(isOuWithinSubtree("/hq/ops/night/", "/hq/ops")).toBe(true);
  });

  it("maps eligible audience scopes strictly by RBAC role", () => {
    expect(resolveEligibleAudiencesForRole("ORG_OWNER")).toEqual([
      "ALL_ACTIVE_STAFF",
      "MANAGERS_AND_HR",
      "HR_ONLY",
    ]);
    expect(resolveEligibleAudiencesForRole("PEOPLE_ADMIN")).toEqual([
      "ALL_ACTIVE_STAFF",
      "MANAGERS_AND_HR",
      "HR_ONLY",
    ]);
    expect(resolveEligibleAudiencesForRole("PEOPLE_MANAGER")).toEqual([
      "ALL_ACTIVE_STAFF",
      "MANAGERS_AND_HR",
    ]);
    expect(resolveEligibleAudiencesForRole("EMPLOYEE")).toEqual([
      "ALL_ACTIVE_STAFF",
    ]);
    expect(resolveEligibleAudiencesForRole("PRE_BOARDING")).toEqual([]);
    expect(resolveEligibleAudiencesForRole("PLATFORM_SUPERADMIN")).toEqual([]);
  });

  it("detects clinical Health-SPI content and personal employee lookups", () => {
    expect(
      detectHandbookHealthSpiContent("Employee chest x-ray showed PTB diagnosis.")
    ).toBe(true);
    expect(
      detectHandbookHealthSpiContent(
        "Show me the PEME result and urinalysis report."
      )
    ).toBe(true);
    expect(
      detectHandbookHealthSpiContent(
        "Mental health diagnosis record for an associate."
      )
    ).toBe(true);
    expect(
      detectHandbookHealthSpiContent(
        "How many days of Service Incentive Leave do employees get?"
      )
    ).toBe(false);

    expect(
      detectPersonalEmployeeLookupQuery("What is Bea Navarro's salary and TIN?")
    ).toBe(true);
    expect(
      detectPersonalEmployeeLookupQuery("Show me CW-007 PEME and 201 file.")
    ).toBe(true);
    expect(
      detectPersonalEmployeeLookupQuery("What is the meal break policy?")
    ).toBe(false);
  });

  it("returns grounded citations ranked by BM25 relevance with locked disclaimer", () => {
    const candidates = toCandidates(SAMPLE_HANDBOOK_MD);
    const res = answerHandbookQuestionDeterministic({
      question: "How many days of Service Incentive Leave are granted annually?",
      roleSnapshot: "EMPLOYEE",
      candidateChunks: candidates,
    });

    expect(res.abstained).toBe(false);
    expect(res.groundedCitationCount).toBeGreaterThanOrEqual(1);
    expect(res.answer.citations[0]?.sectionHeading).toBe(
      "Service Incentive Leave"
    );
    expect(res.answer.disclaimer).toBe(HANDBOOK_RAG_DISCLAIMER);
    expect(res.answer.zeroHealthSpiGuarantee).toBe(true);
    expect(res.answer.zeroRawPiiGuarantee).toBe(true);
    expect(res.questionFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("abstains strictly with zero citations on ungrounded queries, empty corpus, or personal lookups", () => {
    const candidates = toCandidates(SAMPLE_HANDBOOK_MD);

    const ungrounded = answerHandbookQuestionDeterministic({
      question: "What is our helicopter reimbursement policy for lunar travel?",
      roleSnapshot: "EMPLOYEE",
      candidateChunks: candidates,
    });
    expect(ungrounded.abstained).toBe(true);
    expect(ungrounded.groundedCitationCount).toBe(0);
    expect(ungrounded.answer.citations).toEqual([]);

    const empty = answerHandbookQuestionDeterministic({
      question: "Service Incentive Leave",
      roleSnapshot: "EMPLOYEE",
      candidateChunks: [],
    });
    expect(empty.abstained).toBe(true);
    expect(empty.answer.citations).toEqual([]);

    const personal = answerHandbookQuestionDeterministic({
      question: "What is my coworker's salary and bank account?",
      roleSnapshot: "EMPLOYEE",
      candidateChunks: candidates,
    });
    expect(personal.abstained).toBe(true);
    expect(personal.answer.citations).toEqual([]);
    expect(personal.answer.abstentionReason).toContain(
      "PERSONAL_RECORD_LOOKUP_REFUSED"
    );
  });

  it("throws 422_AI_HEALTH_SPI_QUERY_FORBIDDEN on clinical questions", () => {
    const candidates = toCandidates(SAMPLE_HANDBOOK_MD);
    try {
      answerHandbookQuestionDeterministic({
        question: "Explain this employee's HIV diagnosis and CBC lab result",
        roleSnapshot: "EMPLOYEE",
        candidateChunks: candidates,
      });
      throw new Error("Expected HandbookRagError");
    } catch (err) {
      expect(err).toBeInstanceOf(HandbookRagError);
      expect((err as HandbookRagError).code).toBe(
        "422_AI_HEALTH_SPI_QUERY_FORBIDDEN"
      );
    }
  });

  it("validates external_zdr SSRF, sends ZDR headers, and falls back when citedChunkIds are hallucinated", async () => {
    expect(() =>
      createExternalZdrHandbookRagForConfig({
        endpoint: "http://127.0.0.1:8080/rag",
        apiKey: "sk-test-placeholder-key",
        model: "zdr-model-v1",
      })
    ).toThrow();

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          answerSummary: "Hallucinated summary citing invalid chunk.",
          citedChunkIds: ["non-existent-chunk-id-999"],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const provider = createExternalZdrHandbookRagForConfig({
      endpoint: "https://ai-zdr.example/v1/handbook",
      apiKey: "sk-test-placeholder-key",
      model: "zdr-model-v1",
    });

    const candidates = toCandidates(SAMPLE_HANDBOOK_MD);
    const result = await provider.answerQuestion({
      question: "What are the remote work and VPN security rules?",
      roleSnapshot: "EMPLOYEE",
      candidateChunks: candidates,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    const headers = init?.headers as Record<string, string>;
    expect(headers["X-Data-Retention"]).toBe("none");
    expect(headers["X-No-Training"]).toBe("true");
    expect(headers["X-Zero-Data-Retention"]).toBe("true");

    // Must fall back to verified deterministic citations & summary (never hallucinated chunk ID)
    expect(result.abstained).toBe(false);
    expect(result.answer.citations.every((c) => c.ahcId !== "non-existent-chunk-id-999")).toBe(true);
    expect(result.answer.answerSummary).not.toContain("Hallucinated summary");
    expect(result.answer.disclaimer).toBe(HANDBOOK_RAG_DISCLAIMER);
  });
});
