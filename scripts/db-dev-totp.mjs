#!/usr/bin/env node
/**
 * Loombrace Local/Dev TOTP Code Helper (`pnpm db:dev-totp <email>`).
 *
 * Reads the encrypted `two_factors.tfa_secret` row for the specified seeded
 * dev email, decrypts it using Better Auth's `symmetricDecrypt`, and prints
 * the current 6-digit RFC 6238 TOTP code + seconds remaining.
 *
 * Safety:
 * - Refuses to run when `NODE_ENV === "production"`.
 * - Never prints `DATABASE_URL`, `BETTER_AUTH_SECRET`, or decrypted TOTP secrets.
 */

import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import process from "node:process";
import { symmetricDecrypt } from "better-auth/crypto";
import postgres from "postgres";

const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const KNOWN_AAL2_EMAILS = [
  "elena.reyes@cebuwave.example",
  "camille.soriano@cebuwave.example",
  "marco.villanueva@cebuwave.example",
  "ops.superadmin@loombrace.example",
];

function redactConnectionStrings(text) {
  return String(text ?? "").replace(
    /postgres(?:ql)?:\/\/[^\s'"]+/gi,
    "postgresql://[REDACTED]"
  );
}

function requiresTls(connectionUrl) {
  try {
    const parsed = new URL(connectionUrl);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    return (
      sslMode === "require" ||
      sslMode === "verify-ca" ||
      sslMode === "verify-full"
    );
  } catch {
    return /sslmode=(?:require|verify-ca|verify-full)/i.test(connectionUrl);
  }
}

function decodeBase32(encoded) {
  const cleaned = encoded.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const output = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(output);
}

function computeTotpCode(keyBytes, timeStep) {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(timeStep), 0);

  const digest = createHmac("sha1", keyBytes).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binaryCode =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binaryCode % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    process.stderr.write(
      "Refusing to run dev TOTP helper when NODE_ENV=production.\n"
    );
    process.exit(1);
  }

  const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");
  const targetEmail = (rawArgs[0] ?? "").trim().toLowerCase();

  if (!targetEmail || !targetEmail.includes("@")) {
    process.stderr.write(
      "Usage: pnpm db:dev-totp <seeded-email>\n" +
        `AAL2 seeded accounts:\n  - ${KNOWN_AAL2_EMAILS.join("\n  - ")}\n`
    );
    process.exit(1);
  }

  if (existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  const authSecret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";

  if (!databaseUrl) {
    process.stderr.write(
      "Error: DATABASE_URL is not set in .env.local or the runtime environment.\n"
    );
    process.exit(1);
  }

  if (
    !authSecret ||
    authSecret.startsWith("change_me_") ||
    Buffer.byteLength(authSecret, "utf8") < 32
  ) {
    process.stderr.write(
      "Error: BETTER_AUTH_SECRET (>= 32 bytes) is not configured in .env.local.\n"
    );
    process.exit(1);
  }

  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    idle_timeout: 10,
    connect_timeout: 15,
    ssl: requiresTls(databaseUrl) ? "require" : undefined,
    onnotice: () => {},
  });

  try {
    const rows = await sql`
      SELECT
        u.usr_email,
        u.usr_name,
        t.tfa_secret,
        t.tfa_last_used_step
      FROM public.users u
      INNER JOIN public.two_factors t ON t.tfa_usr_id = u.usr_id
      WHERE lower(u.usr_email) = ${targetEmail}
      LIMIT 1
    `;

    const row = rows[0];
    if (!row) {
      process.stderr.write(
        `No enrolled TOTP record found for "${targetEmail}". Run "pnpm db:seed-dev" first or pass an AAL2 account email.\n`
      );
      process.exit(1);
    }

    const decrypted = await symmetricDecrypt({
      key: authSecret,
      data: row.tfa_secret,
    });

    const keyBytes = decrypted.startsWith("base32:")
      ? decodeBase32(decrypted.slice(7))
      : Buffer.from(decrypted, "utf8");

    const nowSeconds = Math.floor(Date.now() / 1000);
    const timeStep = Math.floor(nowSeconds / TOTP_PERIOD_SECONDS);
    const secondsRemaining =
      TOTP_PERIOD_SECONDS - (nowSeconds % TOTP_PERIOD_SECONDS);
    const code = computeTotpCode(keyBytes, timeStep);
    const alreadyUsed =
      row.tfa_last_used_step !== null &&
      Number(row.tfa_last_used_step) >= timeStep;

    process.stdout.write(
      [
        `Account    : ${row.usr_name} <${row.usr_email}>`,
        `TOTP Code  : ${code}`,
        `Valid For  : ${secondsRemaining}s remaining (30s step #${timeStep})`,
        `Replay Note: ${alreadyUsed ? "Step already consumed (409_TOTP_CODE_ALREADY_USED until next 30s window)" : "Unused step (ready for single-use verification)"}`,
      ].join("\n") + "\n"
    );
  } catch (err) {
    process.stderr.write(
      `Dev TOTP helper error: ${redactConnectionStrings(err?.message ?? err)}\n`
    );
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

await main();
