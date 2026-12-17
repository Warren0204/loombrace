#!/usr/bin/env node
/**
 * Loombrace On-Demand Live Object Storage Smoke Verifier (`pnpm storage:verify`).
 *
 * Verifies live Cloudflare R2 / S3-compatible connectivity against `S3_BUCKET`
 * using a tiny synthetic `.txt` PUT -> HEAD -> 60s pre-signed GET -> DELETE
 * round-trip under `_smoke/`, cleans up in `finally`, and NEVER prints
 * `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, or signed query strings.
 */

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import process from "node:process";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

function describeEndpointHost(rawEndpoint) {
  try {
    const parsed = new URL(rawEndpoint);
    return parsed.host;
  } catch {
    return "(configured-endpoint)";
  }
}

function redactErrorText(text) {
  return String(text ?? "")
    .replace(/X-Amz-Signature=[0-9a-f]+/gi, "X-Amz-Signature=[REDACTED]")
    .replace(/X-Amz-Credential=[^&\s'"]+/gi, "X-Amz-Credential=[REDACTED]");
}

async function main() {
  if (existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }

  const endpoint = process.env.S3_ENDPOINT?.trim() ?? "";
  const region = process.env.S3_REGION?.trim() || "auto";
  const bucket = process.env.S3_BUCKET?.trim() ?? "";
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() ?? "";
  const forcePathStyle =
    (process.env.S3_FORCE_PATH_STYLE ?? "false").trim().toLowerCase() === "true";

  if (
    !endpoint ||
    !bucket ||
    !accessKeyId ||
    !secretAccessKey ||
    secretAccessKey.startsWith("change_me_")
  ) {
    process.stderr.write(
      "Storage smoke verification FAILED: S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and non-placeholder S3_SECRET_ACCESS_KEY must be configured in .env.local or the environment.\n"
    );
    process.exit(1);
  }

  const hostLabel = describeEndpointHost(endpoint);
  const smokeKey = `_smoke/verify-${randomUUID()}.txt`;
  const smokePayload = `loombrace-r2-smoke-ok:${new Date().toISOString()}\n`;
  const smokeBuffer = Buffer.from(smokePayload, "utf8");

  const client = new S3Client({
    endpoint,
    region,
    forcePathStyle,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  let putSucceeded = false;

  try {
    process.stdout.write(
      `Verifying live object storage connectivity (bucket=${bucket}, host=${hostLabel}, region=${region}, pathStyle=${forcePathStyle})...\n`
    );

    // 1. PUT
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: smokeKey,
        Body: smokeBuffer,
        ContentType: "text/plain; charset=utf-8",
        CacheControl: "no-store",
      })
    );
    putSucceeded = true;
    process.stdout.write(`  [PASS] PUT ${smokeKey} (${smokeBuffer.byteLength} bytes)\n`);

    // 2. HEAD
    const headRes = await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: smokeKey,
      })
    );
    if (Number(headRes.ContentLength ?? 0) !== smokeBuffer.byteLength) {
      throw new Error(
        `HEAD ContentLength mismatch: expected ${smokeBuffer.byteLength}, got ${headRes.ContentLength}`
      );
    }
    process.stdout.write(`  [PASS] HEAD verified ContentLength=${headRes.ContentLength}\n`);

    // 3. 60-second Pre-Signed GET
    const signedGetUrl = await getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: smokeKey,
        ResponseContentDisposition: 'attachment; filename="smoke-verify.txt"',
        ResponseContentType: "text/plain; charset=utf-8",
        ResponseCacheControl: "no-store",
      }),
      { expiresIn: 60 }
    );

    const getRes = await fetch(signedGetUrl, { method: "GET" });
    if (!getRes.ok) {
      throw new Error(`Pre-signed GET failed with HTTP ${getRes.status}`);
    }
    const fetchedText = await getRes.text();
    if (fetchedText !== smokePayload) {
      throw new Error("Pre-signed GET payload mismatch against uploaded bytes.");
    }
    process.stdout.write("  [PASS] Pre-signed GET (60s TTL) round-trip verified\n");
  } catch (err) {
    process.stderr.write(
      `Storage smoke verification FAILED (bucket=${bucket}, host=${hostLabel}): ${redactErrorText(
        err?.message ?? err
      )}\n`
    );
    process.exitCode = 1;
  } finally {
    if (putSucceeded) {
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: bucket,
            Key: smokeKey,
          })
        );
        process.stdout.write(`  [PASS] DELETE cleaned up ${smokeKey}\n`);
      } catch (cleanupErr) {
        process.stderr.write(
          `Warning: cleanup DELETE failed for ${smokeKey}: ${redactErrorText(
            cleanupErr?.message ?? cleanupErr
          )}\n`
        );
        process.exitCode = 1;
      }
    }
    client.destroy();
  }

  if (!process.exitCode) {
    process.stdout.write(
      `\nStorage verification PASSED: bucket=${bucket} host=${hostLabel}\n`
    );
  }
}

await main();
