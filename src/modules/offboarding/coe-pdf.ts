import { computeSha256Hex } from "@/lib/providers/storage";
import {
  buildCoePdfPages,
  type CoePdfInput,
} from "@/lib/workspace/offboarding-engine";
import { buildDeterministicPdfBuffer } from "@/modules/vault-201/pdf-generator";

/**
 * Generates a frozen, structurally valid `%PDF-1.4` DOLE Labor Advisory No. 06-20
 * Certificate of Employment reusing Loombrace's deterministic PDF generator
 * (zero external PDF dependencies) and returns its cryptographic SHA-256 digest.
 */
export function buildCoePdf(input: CoePdfInput): {
  readonly buffer: Buffer;
  readonly sha256Hex: string;
} {
  const pages = buildCoePdfPages(input);
  const buffer = buildDeterministicPdfBuffer(pages);
  return {
    buffer,
    sha256Hex: computeSha256Hex(buffer),
  };
}
