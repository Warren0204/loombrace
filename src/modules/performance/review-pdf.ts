import { computeSha256Hex } from "@/lib/providers/storage";
import {
  buildPerformanceReviewPdfPages,
  type PerformanceReviewPdfInput,
} from "@/lib/workspace/performance-engine";
import { buildDeterministicPdfBuffer } from "@/modules/vault-201/pdf-generator";

/**
 * Generates a frozen, structurally valid `%PDF-1.4` performance review archive
 * with an appended RA 8792 Electronic Acknowledgment Certificate page reusing
 * Loombrace's pure-TS deterministic PDF generator (zero external dependencies)
 * and computes its cryptographic SHA-256 verification digest.
 */
export function buildPerformanceReviewPdf(input: PerformanceReviewPdfInput): {
  readonly buffer: Buffer;
  readonly sha256Hex: string;
} {
  const pages = buildPerformanceReviewPdfPages(input);
  const buffer = buildDeterministicPdfBuffer(pages);
  return {
    buffer,
    sha256Hex: computeSha256Hex(buffer),
  };
}
