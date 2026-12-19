import { computeSha256Hex } from "@/lib/providers/storage";
import {
  buildFrozenPayslipLines,
  type PayslipPdfInput,
} from "@/lib/workspace/payroll-engine";
import { buildDeterministicPdfBuffer } from "@/modules/vault-201/pdf-generator";

/**
 * Generates a frozen, structurally valid `%PDF-1.4` payslip binary reusing
 * Loombrace's pure-TS deterministic PDF generator (zero external dependencies)
 * and computes its cryptographic SHA-256 verification digest.
 */
export function buildFrozenPayslipPdf(input: PayslipPdfInput): {
  readonly buffer: Buffer;
  readonly sha256Hex: string;
} {
  const lines = buildFrozenPayslipLines(input);
  const buffer = buildDeterministicPdfBuffer([lines]);
  return {
    buffer,
    sha256Hex: computeSha256Hex(buffer),
  };
}
