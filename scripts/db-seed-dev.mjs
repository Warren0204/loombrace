#!/usr/bin/env node
/**
 * Loombrace Idempotent Local/Dev Role Seed Script (`pnpm db:seed-dev`).
 *
 * Seeds `CebuWave Operations Inc.` (`cebuwave`), 3 organization units,
 * 5 built-in permission groups (ranks 100/80/70/50/20), and 7 test accounts
 * covering every Loombrace role using Better Auth's native Scrypt password
 * hashing and XChaCha20-Poly1305 TOTP secret encryption.
 *
 * Safety:
 * - Refuses to run when `NODE_ENV === "production"`.
 * - Never prints `DATABASE_URL`, `BETTER_AUTH_SECRET`, or raw credentials from `.env.local`.
 */

import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
} from "node:crypto";
import { existsSync } from "node:fs";
import process from "node:process";
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { hashPassword, symmetricEncrypt } from "better-auth/crypto";
import postgres from "postgres";

function canonicalJsonStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  }
  const obj = value;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`)
    .join(",")}}`;
}

function sha256Hex(payload) {
  return createHash("sha256").update(canonicalJsonStringify(payload)).digest("hex");
}

function sha256BufferHex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function derEncodeLen(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  let cursor = length;
  while (cursor > 0) {
    bytes.unshift(cursor & 0xff);
    cursor >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derEncodeLen(content.length), content]);
}

function derSeq(...items) {
  return derTag(0x30, Buffer.concat(items));
}

function derInt(bytes) {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0 && (bytes[start + 1] & 0x80) === 0) {
    start += 1;
  }
  const slice = bytes.subarray(start);
  const pad = slice.length > 0 && (slice[0] & 0x80) !== 0;
  return derTag(0x02, pad ? Buffer.concat([Buffer.from([0x00]), slice]) : slice);
}

function derOid(parts) {
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    const enc = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      enc.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...enc);
  }
  return derTag(0x06, Buffer.from(out));
}

function derGenTime(date) {
  const p = (n) => String(n).padStart(2, "0");
  return derTag(
    0x18,
    Buffer.from(
      `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`,
      "ascii"
    )
  );
}

/**
 * Generates a self-signed EC P-256 public X.509 certificate PEM dynamically
 * at runtime and immediately discards the private key (zero committed keys).
 */
function generateRuntimePublicSamlCert(commonName) {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spkiDer = pair.publicKey.export({ format: "der", type: "spki" });
  const sigAlgId = derSeq(derOid([1, 2, 840, 10045, 4, 3, 2]));
  const name = derSeq(
    derTag(0x31, derSeq(derOid([2, 5, 4, 3]), derTag(0x0c, Buffer.from(commonName, "utf8"))))
  );
  const serial = randomBytes(12);
  serial[0] &= 0x7f;
  const now = new Date();
  const notBefore = new Date(now.getTime() - 60_000);
  const notAfter = new Date(now.getTime() + 365 * 86_400_000);
  const tbs = derSeq(
    derTag(0xa0, derInt(Buffer.from([0x02]))),
    derInt(serial),
    sigAlgId,
    name,
    derSeq(derGenTime(notBefore), derGenTime(notAfter)),
    name,
    spkiDer
  );
  const signature = cryptoSign("sha256", tbs, pair.privateKey);
  const certDer = derSeq(tbs, sigAlgId, derTag(0x03, Buffer.concat([Buffer.from([0x00]), signature])));
  const lines = certDer.toString("base64").match(/.{1,64}/g)?.join("\n") ?? "";
  return {
    certPem: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`,
    sha256Fingerprint: sha256BufferHex(certDer),
  };
}

function escapePdfText(raw) {
  return String(raw ?? "")
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/**
 * Generates a genuinely renderable, structurally valid `%PDF-1.4` document
 * with Helvetica Type1 font, readable text content, valid xref offsets, and `%%EOF`.
 */
function buildRenderableSeedPdfBuffer(doc) {
  const lines = [
    "LOOMBRACE — VERIFIED 201 DOCUMENT ARCHIVE SAMPLE",
    "======================================================================",
    "",
    `Document Title    : ${doc.title}`,
    `Document ID       : ${doc.id}`,
    `Template Code     : ${doc.tplCode}`,
    `Category          : ${doc.category}`,
    `Retention Class   : ${doc.retention} (until ${doc.retentionUntil})`,
    `File Name         : ${doc.fileName}`,
    "",
    "Synthetic local/dev 201 record stored in private Cloudflare R2 storage.",
    "Zero real personal data. Served strictly via 60-second pre-signed GET.",
  ];

  const contentLines = ["BT", "/F1 11 Tf", "48 740 Td", "16 TL"];
  for (let i = 0; i < lines.length; i += 1) {
    const safe = escapePdfText(lines[i]);
    contentLines.push(i === 0 ? `(${safe}) Tj` : `T* (${safe}) Tj`);
  }
  contentLines.push("ET");
  const streamData = contentLines.join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [5 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(streamData, "latin1")} >>\nstream\n${streamData}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>",
  ];

  const chunks = ["%PDF-1.4\n"];
  const offsets = [0];
  let byteOffset = Buffer.byteLength(chunks[0], "latin1");

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(byteOffset);
    const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    chunks.push(entry);
    byteOffset += Buffer.byteLength(entry, "latin1");
  }

  const xrefStart = byteOffset;
  const xrefLines = [
    `xref\n0 ${objects.length + 1}\n`,
    "0000000000 65535 f \n",
  ];
  for (let i = 1; i <= objects.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(chunks.join("") + xrefLines.join("") + trailer, "latin1");
}

/**
 * Generates a genuinely decodable 160x120 Baseline DCT JFIF JPEG (ITU-T T.81)
 * with embedded COM metadata so Chromium decodes `naturalWidth === 160` and
 * `naturalHeight === 120` cleanly with deterministic SHA-256 verification.
 */
function buildDecodableSeedJpegBuffer(doc) {
  const commentBytes = Buffer.from(
    `Loombrace Synthetic 201 Scan | ${doc.id} | ${doc.fileName}`,
    "ascii"
  );
  const comLen = commentBytes.byteLength + 2;
  const comHeader = Buffer.from([
    0xff,
    0xfe,
    (comLen >> 8) & 0xff,
    comLen & 0xff,
  ]);

  const soi = Buffer.from([0xff, 0xd8]);
  // APP0 JFIF 1.01, 72x72 DPI
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
    0x00, 0x48, 0x00, 0x48, 0x00, 0x00,
  ]);
  // DQT table 0 (8-bit precision, 64 quantization values)
  const dqt = Buffer.concat([
    Buffer.from([0xff, 0xdb, 0x00, 0x43, 0x00]),
    Buffer.alloc(64, 0x08),
  ]);
  // SOF0 Baseline DCT: 8-bit, height=120 (0x0078), width=160 (0x00A0), 1 grayscale component
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x78, 0x00, 0xa0, 0x01, 0x01, 0x11,
    0x00,
  ]);
  // DHT DC table 0: single 1-bit code `0` -> symbol 0x00 (DC diff 0)
  const dhtDc = Buffer.from([
    0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  // DHT AC table 0: single 1-bit code `0` -> symbol 0x00 (EOB)
  const dhtAc = Buffer.from([
    0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  // SOS: 1 component (id=1, DC=0/AC=0), Ss=0, Se=63, Ah/Al=0
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  ]);
  // 160x120 / (8x8) = 300 MCUs * 2 zero bits (DC=0, EOB=0) = 600 zero bits = 75 bytes
  const scanData = Buffer.alloc(75, 0x00);
  const eoi = Buffer.from([0xff, 0xd9]);

  return Buffer.concat([
    soi,
    app0,
    comHeader,
    commentBytes,
    dqt,
    sof0,
    dhtDc,
    dhtAc,
    sos,
    scanData,
    eoi,
  ]);
}

function redactStorageError(text) {
  return String(text ?? "")
    .replace(/X-Amz-Signature=[0-9a-f]+/gi, "X-Amz-Signature=[REDACTED]")
    .replace(/X-Amz-Credential=[^&\s'"]+/gi, "X-Amz-Credential=[REDACTED]");
}

function addDaysIso(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const DEV_PASSPHRASE = "loombrace dev test pass";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const SELF_SERVICE_CAPABILITIES = [
  "self.workspace.view",
  "self.attendance.punch",
  "self.presence.view_ou",
  "self.dtr.request_correction",
  "self.vault.view_own",
  "self.probation.acknowledge",
  "self.leave.manage",
  "self.payslips.view",
  "self.performance.manage",
];

const PERMISSION_GROUP_SEEDS = [
  {
    id: "11111111-1111-4111-8111-000000000101",
    code: "ORG_OWNER",
    name: "Organization Owner",
    description:
      "Full organization governance, continuity protection, DNS domain lock, billing entitlements, and tenant-wide oversight.",
    rank: 100,
    capabilities: [
      "dashboard.overview.view",
      "org.units.manage",
      "governance.groups.manage",
      "governance.owners.manage",
      "governance.scopes.delegate",
      "roster.staff.manage",
      "roster.csv.import",
      "offboarding.revoke.execute",
      "operations.floor.view",
      "operations.policy.manage",
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "attendance.shortened_meal.authorize",
      "leave.policies.manage",
      "leave.balances.adjust",
      "leave.requests.approve",
      "payroll.runs.manage",
      "payroll.compensation.manage",
      "performance.cycles.manage",
      "performance.calibrate.manage",
      "performance.reviews.manage_reports",
      "onboarding.desk.manage",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.oversight.view",
      "probation.templates.manage",
      "probation.outcome.commit",
      "compliance.audit.view",
      "compliance.incidents.manage",
      "compliance.asir.export",
      "compliance.ai_governance.manage",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "vault.dole_packet.export",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000102",
    code: "PEOPLE_ADMIN",
    name: "Global People Admin",
    description:
      "Tenant-wide HR & DPO administration covering 201 vault governance, PEME isolation, onboarding, OU management, and scoped HRBP delegation.",
    rank: 80,
    capabilities: [
      "dashboard.overview.view",
      "org.units.manage",
      "governance.groups.manage",
      "governance.scopes.delegate",
      "roster.staff.manage",
      "roster.csv.import",
      "offboarding.revoke.execute",
      "operations.floor.view",
      "operations.policy.manage",
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "attendance.shortened_meal.authorize",
      "leave.policies.manage",
      "leave.balances.adjust",
      "leave.requests.approve",
      "payroll.runs.manage",
      "payroll.compensation.manage",
      "performance.cycles.manage",
      "performance.calibrate.manage",
      "performance.reviews.manage_reports",
      "onboarding.desk.manage",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.oversight.view",
      "probation.templates.manage",
      "probation.outcome.commit",
      "compliance.audit.view",
      "compliance.incidents.manage",
      "compliance.asir.export",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "vault.dole_packet.export",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000103",
    code: "PEOPLE_ADMIN_SCOPED",
    name: "Scoped People Admin (HRBP)",
    description:
      "OU-scoped HR Business Partner limited strictly to assigned organization units for 201 vault, PEME, onboarding, roster, and OU attendance.",
    rank: 70,
    capabilities: [
      "roster.staff.manage",
      "roster.csv.import",
      "offboarding.revoke.execute",
      "operations.floor.view",
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "attendance.shortened_meal.authorize",
      "leave.balances.adjust",
      "leave.requests.approve",
      "payroll.compensation.manage",
      "performance.calibrate.manage",
      "performance.reviews.manage_reports",
      "onboarding.desk.manage",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.oversight.view",
      "probation.outcome.commit",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "vault.dole_packet.export",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000104",
    code: "PEOPLE_MANAGER",
    name: "People Manager",
    description:
      "Direct and indirect reporting-line supervision for shift coverage, live break alerts, non-SPI readiness, and probation recommendations.",
    rank: 50,
    capabilities: [
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "leave.requests.approve",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "performance.reviews.manage_reports",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000105",
    code: "EMPLOYEE",
    name: "Active Employee",
    description:
      "Self-service shift punching, break tracking, personal 201 document copy access, and team presence.",
    rank: 20,
    capabilities: [...SELF_SERVICE_CAPABILITIES],
  },
];

const SEED_ACCOUNTS = [
  {
    key: "owner",
    userId: "22222222-2222-4222-8222-000000000001",
    accountRowId: "33333333-3333-4333-8333-000000000001",
    twoFactorRowId: "44444444-4444-4444-8444-000000000001",
    memId: "55555555-5555-4555-8555-000000000001",
    mgsId: "66666666-6666-4666-8666-000000000001",
    empId: "77777777-7777-4777-8777-000000000001",
    roleLabel: "ORG_OWNER (Global)",
    email: "elena.reyes@cebuwave.example",
    name: "Elena Reyes",
    isSuperadmin: false,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-owner-01",
    backupCodes: [
      "DEV01-AAA01",
      "DEV01-BBB02",
      "DEV01-CCC03",
      "DEV01-DDD04",
      "DEV01-EEE05",
      "DEV01-FFF06",
    ],
    baseAccessLevel: "ORG_OWNER",
    groupCode: "ORG_OWNER",
    isDpo: false,
    scopeType: "ALL",
    scopeOuPath: null,
    includeChildren: true,
    empCode: "CW-001",
    empOuPath: "/hq/finance/",
    reportsToKey: null,
    jobTitle: "Chief Executive Officer",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: false,
    homeRoute: "/dashboard",
  },
  {
    key: "admin",
    userId: "22222222-2222-4222-8222-000000000002",
    accountRowId: "33333333-3333-4333-8333-000000000002",
    twoFactorRowId: "44444444-4444-4444-8444-000000000002",
    memId: "55555555-5555-4555-8555-000000000002",
    mgsId: "66666666-6666-4666-8666-000000000002",
    empId: "77777777-7777-4777-8777-000000000002",
    roleLabel: "PEOPLE_ADMIN (Global · DPO)",
    email: "camille.soriano@cebuwave.example",
    name: "Camille Soriano",
    isSuperadmin: false,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-admin-02",
    backupCodes: [
      "DEV02-AAA01",
      "DEV02-BBB02",
      "DEV02-CCC03",
      "DEV02-DDD04",
      "DEV02-EEE05",
      "DEV02-FFF06",
    ],
    baseAccessLevel: "PEOPLE_ADMIN",
    groupCode: "PEOPLE_ADMIN",
    isDpo: true,
    scopeType: "ALL",
    scopeOuPath: null,
    includeChildren: true,
    empCode: "CW-002",
    empOuPath: "/hq/",
    reportsToKey: "owner",
    jobTitle: "Head of People & Culture",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/vault",
  },
  {
    key: "hrbp",
    userId: "22222222-2222-4222-8222-000000000003",
    accountRowId: "33333333-3333-4333-8333-000000000003",
    twoFactorRowId: "44444444-4444-4444-8444-000000000003",
    memId: "55555555-5555-4555-8555-000000000003",
    mgsId: "66666666-6666-4666-8666-000000000003",
    empId: "77777777-7777-4777-8777-000000000003",
    roleLabel: "PEOPLE_ADMIN (Scoped · Ops)",
    email: "marco.villanueva@cebuwave.example",
    name: "Marco Villanueva",
    isSuperadmin: false,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-hrbp-03",
    backupCodes: [
      "DEV03-AAA01",
      "DEV03-BBB02",
      "DEV03-CCC03",
      "DEV03-DDD04",
      "DEV03-EEE05",
      "DEV03-FFF06",
    ],
    baseAccessLevel: "PEOPLE_ADMIN",
    groupCode: "PEOPLE_ADMIN_SCOPED",
    isDpo: false,
    scopeType: "ASSIGNED_OU",
    scopeOuPath: "/hq/operations/",
    includeChildren: true,
    empCode: "CW-003",
    empOuPath: "/hq/operations/",
    reportsToKey: "admin",
    jobTitle: "Unit HR Business Partner",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/vault",
  },
  {
    key: "manager",
    userId: "22222222-2222-4222-8222-000000000004",
    accountRowId: "33333333-3333-4333-8333-000000000004",
    twoFactorRowId: null,
    memId: "55555555-5555-4555-8555-000000000004",
    mgsId: "66666666-6666-4666-8666-000000000004",
    empId: "77777777-7777-4777-8777-000000000004",
    roleLabel: "PEOPLE_MANAGER",
    email: "rafael.mendoza@cebuwave.example",
    name: "Rafael Mendoza",
    isSuperadmin: false,
    aal2Enrolled: false,
    totpRawAscii: null,
    backupCodes: null,
    baseAccessLevel: "PEOPLE_MANAGER",
    groupCode: "PEOPLE_MANAGER",
    isDpo: false,
    scopeType: "DIRECT_AND_INDIRECT",
    scopeOuPath: "/hq/operations/",
    includeChildren: false,
    empCode: "CW-004",
    empOuPath: "/hq/operations/",
    reportsToKey: "owner",
    jobTitle: "Operations Division Lead",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/team",
  },
  {
    key: "employee",
    userId: "22222222-2222-4222-8222-000000000005",
    accountRowId: "33333333-3333-4333-8333-000000000005",
    twoFactorRowId: null,
    memId: "55555555-5555-4555-8555-000000000005",
    mgsId: "66666666-6666-4666-8666-000000000005",
    empId: "77777777-7777-4777-8777-000000000005",
    roleLabel: "EMPLOYEE",
    email: "bea.navarro@cebuwave.example",
    name: "Bea Navarro",
    isSuperadmin: false,
    aal2Enrolled: false,
    totpRawAscii: null,
    backupCodes: null,
    baseAccessLevel: "EMPLOYEE",
    groupCode: "EMPLOYEE",
    isDpo: false,
    scopeType: "SELF",
    scopeOuPath: "/hq/operations/",
    includeChildren: false,
    empCode: "CW-007",
    empOuPath: "/hq/operations/",
    reportsToKey: "manager",
    jobTitle: "Workforce Support Associate",
    employmentType: "PROBATIONARY",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/me",
  },
  {
    key: "preboarding",
    userId: "22222222-2222-4222-8222-000000000006",
    accountRowId: "33333333-3333-4333-8333-000000000006",
    twoFactorRowId: null,
    memId: "55555555-5555-4555-8555-000000000006",
    mgsId: null,
    empId: "77777777-7777-4777-8777-000000000006",
    roleLabel: "PRE_BOARDING",
    email: "katrina.morales@personal-mail.example",
    name: "Katrina Morales",
    isSuperadmin: false,
    aal2Enrolled: false,
    totpRawAscii: null,
    backupCodes: null,
    baseAccessLevel: "PRE_BOARDING",
    groupCode: null,
    isDpo: false,
    scopeType: null,
    scopeOuPath: null,
    includeChildren: false,
    empCode: "CW-PRE-001",
    empOuPath: "/hq/operations/",
    reportsToKey: "manager",
    jobTitle: "Incoming Operations Specialist",
    employmentType: "PROBATIONARY",
    lifecycleStatus: "PRE_BOARDING",
    isAttendanceTracked: false,
    homeRoute: "/preboarding",
  },
  {
    key: "superadmin",
    userId: "22222222-2222-4222-8222-000000000007",
    accountRowId: "33333333-3333-4333-8333-000000000007",
    twoFactorRowId: "44444444-4444-4444-8444-000000000007",
    memId: null,
    mgsId: null,
    empId: null,
    roleLabel: "PLATFORM_SUPERADMIN",
    email: "ops.superadmin@loombrace.example",
    name: "Loombrace Platform Operator",
    isSuperadmin: true,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-super-04",
    backupCodes: [
      "DEV04-AAA01",
      "DEV04-BBB02",
      "DEV04-CCC03",
      "DEV04-DDD04",
      "DEV04-EEE05",
      "DEV04-FFF06",
    ],
    baseAccessLevel: null,
    groupCode: null,
    isDpo: false,
    scopeType: null,
    scopeOuPath: null,
    includeChildren: false,
    empCode: null,
    empOuPath: null,
    reportsToKey: null,
    jobTitle: null,
    employmentType: null,
    lifecycleStatus: null,
    isAttendanceTracked: false,
    homeRoute: "/superadmin",
  },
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

function describeDatabaseHost(connectionUrl) {
  try {
    const parsed = new URL(connectionUrl);
    const dbName = parsed.pathname.replace(/^\//, "") || "(default)";
    return `${parsed.hostname}/${dbName}`;
  } catch {
    return "(configured database)";
  }
}

/**
 * Encodes UTF-8 bytes into RFC 4648 Base32 (without padding) matching
 * Better Auth's `otpauth://` URI format for authenticator apps.
 */
function encodeUtf8ToBase32(rawAscii) {
  const bytes = Buffer.from(rawAscii, "utf8");
  let bits = 0;
  let value = 0;
  let out = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return out;
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    process.stderr.write(
      "Refusing to run dev role seeder when NODE_ENV=production.\n"
    );
    process.exit(1);
  }

  if (existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    process.stderr.write(
      "Error: DATABASE_URL is not set. Configure DATABASE_URL in .env.local before running pnpm db:seed-dev.\n"
    );
    process.exit(1);
  }

  const authSecret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (
    !authSecret ||
    authSecret.startsWith("change_me_") ||
    Buffer.byteLength(authSecret, "utf8") < 32
  ) {
    process.stderr.write(
      "Error: BETTER_AUTH_SECRET must be set (>= 32 bytes) in .env.local before running pnpm db:seed-dev.\n"
    );
    process.exit(1);
  }

  const tlsEnabled = requiresTls(databaseUrl);
  const targetLabel = describeDatabaseHost(databaseUrl);

  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 15,
    ssl: tlsEnabled ? "require" : undefined,
    onnotice: () => {},
  });

  try {
    process.stdout.write(
      `Seeding dev roles on ${targetLabel} (TLS=${tlsEnabled ? "require" : "disabled"})...\n`
    );

    const hashedPassphrase = await hashPassword(DEV_PASSPHRASE);
    const userIdByKey = new Map();

    // 1. Idempotently upsert all 7 global Better Auth user, credential account, and two_factors rows
    for (const acc of SEED_ACCOUNTS) {
      const [userRow] = await sql`
        INSERT INTO public.users (
          usr_id,
          usr_email,
          usr_email_verified,
          usr_name,
          usr_two_factor_enabled,
          usr_is_platform_superadmin
        )
        VALUES (
          ${acc.userId}::uuid,
          ${acc.email},
          true,
          ${acc.name},
          ${acc.aal2Enrolled},
          ${acc.isSuperadmin}
        )
        ON CONFLICT (usr_email) DO UPDATE SET
          usr_email_verified = true,
          usr_name = EXCLUDED.usr_name,
          usr_two_factor_enabled = EXCLUDED.usr_two_factor_enabled,
          usr_is_platform_superadmin = EXCLUDED.usr_is_platform_superadmin,
          usr_updated_at = now()
        RETURNING usr_id
      `;

      const resolvedUserId = userRow.usr_id;
      userIdByKey.set(acc.key, resolvedUserId);

      await sql`
        INSERT INTO public.accounts (
          acc_id,
          acc_usr_id,
          acc_account_id,
          acc_provider_id,
          acc_password
        )
        VALUES (
          ${acc.accountRowId}::uuid,
          ${resolvedUserId}::uuid,
          ${resolvedUserId},
          'credential',
          ${hashedPassphrase}
        )
        ON CONFLICT (acc_provider_id, acc_account_id) DO UPDATE SET
          acc_password = EXCLUDED.acc_password,
          acc_updated_at = now()
      `;

      if (acc.aal2Enrolled && acc.totpRawAscii && acc.backupCodes) {
        const encryptedSecret = await symmetricEncrypt({
          key: authSecret,
          data: acc.totpRawAscii,
        });
        const encryptedBackupCodes = await symmetricEncrypt({
          key: authSecret,
          data: JSON.stringify(acc.backupCodes),
        });

        await sql`
          INSERT INTO public.two_factors (
            tfa_id,
            tfa_usr_id,
            tfa_secret,
            tfa_backup_codes,
            tfa_verified,
            tfa_failed_verification_count,
            tfa_locked_until
          )
          VALUES (
            ${acc.twoFactorRowId}::uuid,
            ${resolvedUserId}::uuid,
            ${encryptedSecret},
            ${encryptedBackupCodes},
            true,
            0,
            NULL
          )
          ON CONFLICT (tfa_usr_id) DO UPDATE SET
            tfa_secret = EXCLUDED.tfa_secret,
            tfa_backup_codes = EXCLUDED.tfa_backup_codes,
            tfa_verified = true,
            tfa_failed_verification_count = 0,
            tfa_locked_until = NULL,
            tfa_updated_at = now()
        `;
      }
    }

    // 2. Idempotently upsert CebuWave Operations Inc. inside an RLS-scoped transaction
    const orgSeedId = "11111111-1111-4111-8111-000000000001";
    const domainSeedId = "11111111-1111-4111-8111-000000000002";
    const entSeedId = "11111111-1111-4111-8111-000000000003";

    const seedSummary = await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.bypass_rls', 'on', true)`;

      const [orgRow] = await tx`
        INSERT INTO public.organizations (
          org_id,
          org_slug,
          org_name,
          org_jurisdiction,
          org_default_timezone,
          org_email_policy,
          org_is_sandbox,
          org_ai_features_enabled,
          org_setup_completed_at,
          org_dpo_contact_email
        )
        VALUES (
          ${orgSeedId}::uuid,
          'cebuwave',
          'CebuWave Operations Inc.',
          'PH',
          'Asia/Manila',
          'CORPORATE_DOMAIN_ONLY',
          false,
          false,
          now(),
          'camille.soriano@cebuwave.example'
        )
        ON CONFLICT (org_slug) DO UPDATE SET
          org_name = EXCLUDED.org_name,
          org_jurisdiction = EXCLUDED.org_jurisdiction,
          org_default_timezone = EXCLUDED.org_default_timezone,
          org_email_policy = EXCLUDED.org_email_policy,
          org_is_sandbox = false,
          org_setup_completed_at = COALESCE(public.organizations.org_setup_completed_at, now()),
          org_dpo_contact_email = EXCLUDED.org_dpo_contact_email,
          org_updated_at = now()
        RETURNING org_id
      `;

      const orgId = orgRow.org_id;

      // Switch strictly into tenant RLS isolation for all child tables
      await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
      await tx`SELECT set_config('app.organization_id', ${orgId}, true)`;

      // Verified corporate domain
      await tx`
        INSERT INTO public.organization_domains (
          dmn_id,
          dmn_org_id,
          dmn_hostname,
          dmn_is_verified,
          dmn_verification_token,
          dmn_verification_expires_at,
          dmn_verified_at
        )
        VALUES (
          ${domainSeedId}::uuid,
          ${orgId}::uuid,
          'cebuwave.example',
          true,
          'loombrace-dev-dns-verify-cebuwave',
          now() + interval '365 days',
          now()
        )
        ON CONFLICT (dmn_hostname) DO UPDATE SET
          dmn_is_verified = true,
          dmn_verified_at = COALESCE(public.organization_domains.dmn_verified_at, now()),
          dmn_updated_at = now()
      `;

      // Structured SUBSCRIBED_ACTIVE entitlements (zero hardcoded plan names)
      await tx`
        INSERT INTO public.organization_entitlements (
          ent_id,
          ent_org_id,
          ent_status,
          ent_max_active_employees,
          ent_max_org_units,
          ent_max_storage_bytes,
          ent_max_file_bytes,
          ent_max_outbound_emails,
          ent_can_use_webhooks,
          ent_can_use_custom_groups,
          ent_can_use_corporate_domain_lock,
          ent_can_use_bulk_csv
        )
        VALUES (
          ${entSeedId}::uuid,
          ${orgId}::uuid,
          'SUBSCRIBED_ACTIVE',
          100,
          25,
          53687091200,
          10485760,
          5000,
          true,
          true,
          true,
          true
        )
        ON CONFLICT (ent_org_id) DO UPDATE SET
          ent_status = 'SUBSCRIBED_ACTIVE',
          ent_max_active_employees = EXCLUDED.ent_max_active_employees,
          ent_max_org_units = EXCLUDED.ent_max_org_units,
          ent_max_storage_bytes = EXCLUDED.ent_max_storage_bytes,
          ent_max_file_bytes = EXCLUDED.ent_max_file_bytes,
          ent_max_outbound_emails = EXCLUDED.ent_max_outbound_emails,
          ent_can_use_webhooks = true,
          ent_can_use_custom_groups = true,
          ent_can_use_corporate_domain_lock = true,
          ent_can_use_bulk_csv = true,
          ent_updated_at = now()
      `;

      // 3 Organization Units: /hq/, /hq/operations/, /hq/finance/
      const [hqOu] = await tx`
        INSERT INTO public.org_units (
          ou_id,
          ou_org_id,
          ou_parent_ou_id,
          ou_name,
          ou_slug,
          ou_materialized_path,
          ou_depth,
          ou_is_root,
          ou_default_timezone
        )
        VALUES (
          '11111111-1111-4111-8111-000000000011'::uuid,
          ${orgId}::uuid,
          NULL,
          'Headquarters',
          'hq',
          '/hq/',
          0,
          true,
          'Asia/Manila'
        )
        ON CONFLICT (ou_org_id, ou_materialized_path) DO UPDATE SET
          ou_name = EXCLUDED.ou_name,
          ou_slug = EXCLUDED.ou_slug,
          ou_depth = 0,
          ou_is_root = true,
          ou_archived_at = NULL,
          ou_updated_at = now()
        RETURNING ou_id
      `;

      const [opsOu] = await tx`
        INSERT INTO public.org_units (
          ou_id,
          ou_org_id,
          ou_parent_ou_id,
          ou_name,
          ou_slug,
          ou_materialized_path,
          ou_depth,
          ou_is_root,
          ou_default_timezone
        )
        VALUES (
          '11111111-1111-4111-8111-000000000012'::uuid,
          ${orgId}::uuid,
          ${hqOu.ou_id}::uuid,
          'Operations Division',
          'operations',
          '/hq/operations/',
          1,
          false,
          'Asia/Manila'
        )
        ON CONFLICT (ou_org_id, ou_materialized_path) DO UPDATE SET
          ou_parent_ou_id = EXCLUDED.ou_parent_ou_id,
          ou_name = EXCLUDED.ou_name,
          ou_slug = EXCLUDED.ou_slug,
          ou_depth = 1,
          ou_archived_at = NULL,
          ou_updated_at = now()
        RETURNING ou_id
      `;

      const [finOu] = await tx`
        INSERT INTO public.org_units (
          ou_id,
          ou_org_id,
          ou_parent_ou_id,
          ou_name,
          ou_slug,
          ou_materialized_path,
          ou_depth,
          ou_is_root,
          ou_default_timezone
        )
        VALUES (
          '11111111-1111-4111-8111-000000000013'::uuid,
          ${orgId}::uuid,
          ${hqOu.ou_id}::uuid,
          'Finance & Executive',
          'finance',
          '/hq/finance/',
          1,
          false,
          'Asia/Manila'
        )
        ON CONFLICT (ou_org_id, ou_materialized_path) DO UPDATE SET
          ou_parent_ou_id = EXCLUDED.ou_parent_ou_id,
          ou_name = EXCLUDED.ou_name,
          ou_slug = EXCLUDED.ou_slug,
          ou_depth = 1,
          ou_archived_at = NULL,
          ou_updated_at = now()
        RETURNING ou_id
      `;

      const ouIdByPath = new Map([
        ["/hq/", hqOu.ou_id],
        ["/hq/operations/", opsOu.ou_id],
        ["/hq/finance/", finOu.ou_id],
      ]);

      // 5 Built-in Permission Groups (ranks 100 / 80 / 70 / 50 / 20)
      const groupIdByCode = new Map();
      for (const grp of PERMISSION_GROUP_SEEDS) {
        const [grpRow] = await tx`
          INSERT INTO public.permission_groups (
            grp_id,
            grp_org_id,
            grp_code,
            grp_name,
            grp_description,
            grp_privilege_rank,
            grp_is_system,
            grp_capabilities_json
          )
          VALUES (
            ${grp.id}::uuid,
            ${orgId}::uuid,
            ${grp.code},
            ${grp.name},
            ${grp.description},
            ${grp.rank},
            true,
            ${JSON.stringify(grp.capabilities)}::jsonb
          )
          ON CONFLICT (grp_org_id, grp_code) DO UPDATE SET
            grp_name = EXCLUDED.grp_name,
            grp_description = EXCLUDED.grp_description,
            grp_privilege_rank = EXCLUDED.grp_privilege_rank,
            grp_is_system = true,
            grp_capabilities_json = EXCLUDED.grp_capabilities_json,
            grp_updated_at = now()
          RETURNING grp_id
        `;
        groupIdByCode.set(grp.code, grpRow.grp_id);
      }

      // Memberships, Delegated Scopes & Employees (strictly excluding Platform Superadmin)
      const memIdByKey = new Map();
      const empIdByKey = new Map();
      const tenantAccounts = SEED_ACCOUNTS.filter((acc) => !acc.isSuperadmin);

      for (const acc of tenantAccounts) {
        const resolvedUserId = userIdByKey.get(acc.key);
        const primaryGrpId = acc.groupCode
          ? groupIdByCode.get(acc.groupCode)
          : null;

        const [memRow] = await tx`
          INSERT INTO public.organization_memberships (
            mem_id,
            mem_org_id,
            mem_usr_id,
            mem_base_access_level,
            mem_status,
            mem_primary_grp_id,
            mem_is_dpo,
            mem_is_break_glass,
            mem_idle_timeout_mins
          )
          VALUES (
            ${acc.memId}::uuid,
            ${orgId}::uuid,
            ${resolvedUserId}::uuid,
            ${acc.baseAccessLevel},
            'ACTIVE',
            ${primaryGrpId},
            ${acc.isDpo},
            false,
            60
          )
          ON CONFLICT (mem_org_id, mem_usr_id) DO UPDATE SET
            mem_base_access_level = EXCLUDED.mem_base_access_level,
            mem_status = 'ACTIVE',
            mem_primary_grp_id = EXCLUDED.mem_primary_grp_id,
            mem_is_dpo = EXCLUDED.mem_is_dpo,
            mem_idle_timeout_mins = 60,
            mem_terminated_at = NULL,
            mem_updated_at = now()
          RETURNING mem_id
        `;
        memIdByKey.set(acc.key, memRow.mem_id);
      }

      const ownerMemId = memIdByKey.get("owner");

      for (const acc of tenantAccounts) {
        const resolvedMemId = memIdByKey.get(acc.key);
        const primaryGrpId = acc.groupCode
          ? groupIdByCode.get(acc.groupCode)
          : null;

        if (acc.mgsId && acc.scopeType && primaryGrpId) {
          const scopeOuId = acc.scopeOuPath
            ? ouIdByPath.get(acc.scopeOuPath)
            : null;
          const grantedBy =
            resolvedMemId === ownerMemId ? null : ownerMemId;

          await tx`
            INSERT INTO public.membership_group_scopes (
              mgs_id,
              mgs_org_id,
              mgs_mem_id,
              mgs_grp_id,
              mgs_scope_type,
              mgs_ou_id,
              mgs_include_children,
              mgs_granted_by_mem_id
            )
            VALUES (
              ${acc.mgsId}::uuid,
              ${orgId}::uuid,
              ${resolvedMemId}::uuid,
              ${primaryGrpId}::uuid,
              ${acc.scopeType},
              ${scopeOuId},
              ${acc.includeChildren},
              ${grantedBy}
            )
            ON CONFLICT (mgs_id) DO UPDATE SET
              mgs_mem_id = EXCLUDED.mgs_mem_id,
              mgs_grp_id = EXCLUDED.mgs_grp_id,
              mgs_scope_type = EXCLUDED.mgs_scope_type,
              mgs_ou_id = EXCLUDED.mgs_ou_id,
              mgs_include_children = EXCLUDED.mgs_include_children,
              mgs_granted_by_mem_id = EXCLUDED.mgs_granted_by_mem_id
          `;
        }

        const empOuId = ouIdByPath.get(acc.empOuPath);
        const reportsToEmpId = acc.reportsToKey
          ? empIdByKey.get(acc.reportsToKey) ?? null
          : null;
        const isPreBoarding = acc.baseAccessLevel === "PRE_BOARDING";

        const [empRow] = await tx`
          INSERT INTO public.employees (
            emp_id,
            emp_org_id,
            emp_mem_id,
            emp_ou_id,
            emp_reports_to_emp_id,
            emp_code,
            emp_legal_full_name,
            emp_job_title,
            emp_work_email,
            emp_personal_email,
            emp_jurisdiction,
            emp_work_timezone,
            emp_employment_type,
            emp_lifecycle_status,
            emp_is_attendance_tracked
          )
          VALUES (
            ${acc.empId}::uuid,
            ${orgId}::uuid,
            ${resolvedMemId}::uuid,
            ${empOuId}::uuid,
            ${reportsToEmpId},
            ${acc.empCode},
            ${acc.name},
            ${acc.jobTitle},
            ${isPreBoarding ? null : acc.email},
            ${isPreBoarding ? acc.email : null},
            'PH',
            'Asia/Manila',
            ${acc.employmentType},
            ${acc.lifecycleStatus},
            ${acc.isAttendanceTracked}
          )
          ON CONFLICT (emp_org_id, emp_code) DO UPDATE SET
            emp_mem_id = EXCLUDED.emp_mem_id,
            emp_ou_id = EXCLUDED.emp_ou_id,
            emp_reports_to_emp_id = EXCLUDED.emp_reports_to_emp_id,
            emp_legal_full_name = EXCLUDED.emp_legal_full_name,
            emp_job_title = EXCLUDED.emp_job_title,
            emp_work_email = EXCLUDED.emp_work_email,
            emp_personal_email = EXCLUDED.emp_personal_email,
            emp_employment_type = EXCLUDED.emp_employment_type,
            emp_lifecycle_status = EXCLUDED.emp_lifecycle_status,
            emp_is_attendance_tracked = EXCLUDED.emp_is_attendance_tracked,
            emp_updated_at = now()
          RETURNING emp_id
        `;

        empIdByKey.set(acc.key, empRow.emp_id);
      }

      // 2b. Non-login operational roster staff (Jeric in Ops, Hannah in Finance)
      const opsEmployeesExtra = [
        {
          key: "jeric",
          empId: "77777777-7777-4777-8777-000000000008",
          empCode: "CW-006",
          name: "Jeric Bautista",
          jobTitle: "Queue Operations Specialist",
          email: "jeric.bautista@cebuwave.example",
          ouPath: "/hq/operations/",
          reportsToKey: "manager",
          employmentType: "REGULAR",
          actualStartDate: "2025-03-01",
        },
        {
          key: "hannah",
          empId: "77777777-7777-4777-8777-000000000009",
          empCode: "CW-008",
          name: "Hannah Ocampo",
          jobTitle: "Junior Treasury Analyst",
          email: "hannah.ocampo@cebuwave.example",
          ouPath: "/hq/finance/",
          reportsToKey: "owner",
          employmentType: "PROBATIONARY",
          actualStartDate: "2026-07-26",
        },
      ];

      for (const extra of opsEmployeesExtra) {
        const [extraEmp] = await tx`
          INSERT INTO public.employees (
            emp_id,
            emp_org_id,
            emp_mem_id,
            emp_ou_id,
            emp_reports_to_emp_id,
            emp_code,
            emp_legal_full_name,
            emp_job_title,
            emp_work_email,
            emp_jurisdiction,
            emp_work_timezone,
            emp_employment_type,
            emp_lifecycle_status,
            emp_is_attendance_tracked,
            emp_actual_start_date
          )
          VALUES (
            ${extra.empId}::uuid,
            ${orgId}::uuid,
            NULL,
            ${ouIdByPath.get(extra.ouPath)}::uuid,
            ${empIdByKey.get(extra.reportsToKey)}::uuid,
            ${extra.empCode},
            ${extra.name},
            ${extra.jobTitle},
            ${extra.email},
            'PH',
            'Asia/Manila',
            ${extra.employmentType},
            'ACTIVE',
            true,
            ${extra.actualStartDate}::date
          )
          ON CONFLICT (emp_org_id, emp_code) DO UPDATE SET
            emp_ou_id = EXCLUDED.emp_ou_id,
            emp_reports_to_emp_id = EXCLUDED.emp_reports_to_emp_id,
            emp_legal_full_name = EXCLUDED.emp_legal_full_name,
            emp_job_title = EXCLUDED.emp_job_title,
            emp_work_email = EXCLUDED.emp_work_email,
            emp_employment_type = EXCLUDED.emp_employment_type,
            emp_lifecycle_status = 'ACTIVE',
            emp_is_attendance_tracked = true,
            emp_actual_start_date = COALESCE(public.employees.emp_actual_start_date, EXCLUDED.emp_actual_start_date),
            emp_updated_at = now()
          RETURNING emp_id
        `;
        empIdByKey.set(extra.key, extraEmp.emp_id);
      }

      // 2c. Separated Ops employee Lourdes Pascual (CW-010) — strictly TERMINATED so active seat-cap math is unaffected
      const lourdesEmpId = "77777777-7777-4777-8777-000000000010";
      const [lourdesEmp] = await tx`
        INSERT INTO public.employees (
          emp_id,
          emp_org_id,
          emp_mem_id,
          emp_ou_id,
          emp_reports_to_emp_id,
          emp_code,
          emp_legal_full_name,
          emp_job_title,
          emp_work_email,
          emp_recovery_exit_email,
          emp_jurisdiction,
          emp_work_timezone,
          emp_employment_type,
          emp_lifecycle_status,
          emp_is_attendance_tracked,
          emp_actual_start_date,
          emp_separated_at
        )
        VALUES (
          ${lourdesEmpId}::uuid,
          ${orgId}::uuid,
          NULL,
          ${opsOu.ou_id}::uuid,
          ${empIdByKey.get("manager")}::uuid,
          'CW-010',
          'Lourdes Pascual',
          'Former Support Analyst',
          'lourdes.pascual@cebuwave.example',
          'lourdes.pascual@personal-mail.example',
          'PH',
          'Asia/Manila',
          'REGULAR',
          'TERMINATED',
          false,
          '2020-02-01'::date,
          '2022-05-15T00:00:00.000Z'::timestamptz
        )
        ON CONFLICT (emp_org_id, emp_code) DO UPDATE SET
          emp_lifecycle_status = 'TERMINATED',
          emp_is_attendance_tracked = false,
          emp_separated_at = COALESCE(public.employees.emp_separated_at, '2022-05-15T00:00:00.000Z'::timestamptz),
          emp_updated_at = now()
        RETURNING emp_id
      `;
      empIdByKey.set("lourdes", lourdesEmp.emp_id);

      // Ensure tenured staff have actual start dates (>= 12 months for PH SIL eligibility)
      for (const tenuredKey of ["owner", "admin", "hrbp", "manager"]) {
        await tx`
          UPDATE public.employees
          SET emp_actual_start_date = COALESCE(emp_actual_start_date, '2024-06-01'::date),
              emp_updated_at = now()
          WHERE emp_id = ${empIdByKey.get(tenuredKey)}::uuid
        `;
      }

      // Ensure Bea has an explicit actual start date matching her Day-150 probation track
      await tx`
        UPDATE public.employees
        SET emp_actual_start_date = COALESCE(emp_actual_start_date, '2026-07-10'::date),
            emp_updated_at = now()
        WHERE emp_id = ${empIdByKey.get("employee")}::uuid
      `;

      // Ensure Katrina Morales (PRE_BOARDING) has Single-Entry profile defaults & target start date
      await tx`
        UPDATE public.employees
        SET emp_target_start_date = COALESCE(emp_target_start_date, '2026-12-20'::date),
            emp_residential_address = COALESCE(emp_residential_address, 'Unit 14B, Mango Grove Residences, Cebu City 6000, Philippines'),
            emp_emergency_contact_name = COALESCE(emp_emergency_contact_name, 'Ramon Morales'),
            emp_emergency_contact_phone = COALESCE(emp_emergency_contact_phone, '+63 900 000 0101'),
            emp_statutory_ids_json = COALESCE(
              emp_statutory_ids_json,
              '{"sssNumber":"SSS-00-0000000-0","philHealthNumber":"PHIC-00-000000000-0","pagIbigNumber":"HDMF-0000-0000-0000","tinNumber":"TIN-000-000-000-000"}'::jsonb
            ),
            emp_updated_at = now()
        WHERE emp_id = ${empIdByKey.get("preboarding")}::uuid
      `;

      // 3. Default shift_policies (100% idempotent with single-default partial unique index)
      const defaultPolicySeedId = "88888888-8888-4888-8888-000000000001";
      const webhookEventsJson = JSON.stringify({
        BREAK_STARTED: true,
        BACK_TO_WORK: true,
        OVERBREAK_ALERT: true,
      });

      const existingDefaultPol = await tx`
        SELECT pol_id FROM public.shift_policies
        WHERE pol_org_id = ${orgId}::uuid AND pol_is_default = true
        LIMIT 1
      `;

      let defaultPolId;
      if (existingDefaultPol.length > 0) {
        defaultPolId = existingDefaultPol[0].pol_id;
        await tx`
          UPDATE public.shift_policies
          SET pol_name = 'Day Operations Shift (09:00–18:00)',
              pol_iana_timezone = 'Asia/Manila',
              pol_prompt_mode = 'GUIDED',
              pol_meal_min_mins = 60,
              pol_meal_max_offset_mins = 300,
              pol_short_break_mins = 15,
              pol_short_break_count = 2,
              pol_webhook_provider = 'MS_TEAMS',
              pol_webhook_url = 'https://chat-relay.cebuwave.example/webhooks/ops-floor',
              pol_webhook_enabled = true,
              pol_webhook_events_json = ${webhookEventsJson}::jsonb,
              pol_updated_at = now()
          WHERE pol_id = ${defaultPolId}::uuid
        `;
      } else {
        const [insertedPol] = await tx`
          INSERT INTO public.shift_policies (
            pol_id,
            pol_org_id,
            pol_name,
            pol_is_default,
            pol_iana_timezone,
            pol_prompt_mode,
            pol_meal_min_mins,
            pol_meal_max_offset_mins,
            pol_short_break_mins,
            pol_short_break_count,
            pol_webhook_provider,
            pol_webhook_url,
            pol_webhook_enabled,
            pol_webhook_events_json
          )
          VALUES (
            ${defaultPolicySeedId}::uuid,
            ${orgId}::uuid,
            'Day Operations Shift (09:00–18:00)',
            true,
            'Asia/Manila',
            'GUIDED',
            60,
            300,
            15,
            2,
            'MS_TEAMS',
            'https://chat-relay.cebuwave.example/webhooks/ops-floor',
            true,
            ${webhookEventsJson}::jsonb
          )
          RETURNING pol_id
        `;
        defaultPolId = insertedPol.pol_id;
      }

      // 4. Live shift_schedules for tracked staff (including Bea's 21:00–06:00 overnight NSD shift)
      const nowUtc = new Date();
      const todayIso = nowUtc.toISOString().slice(0, 10);
      const yesterdayIso = addDaysIso(todayIso, -1);

      const scheduleSeeds = [
        {
          id: "88888888-8888-4888-8888-000000000101",
          empKey: "admin",
          name: "Day Operations Shift",
          startUtc: `${todayIso}T01:00:00.000Z`,
          endUtc: `${todayIso}T10:00:00.000Z`,
        },
        {
          id: "88888888-8888-4888-8888-000000000102",
          empKey: "hrbp",
          name: "Day Operations Shift",
          startUtc: `${todayIso}T01:00:00.000Z`,
          endUtc: `${todayIso}T10:00:00.000Z`,
        },
        {
          id: "88888888-8888-4888-8888-000000000103",
          empKey: "manager",
          name: "Day Operations Shift",
          startUtc: `${todayIso}T01:00:00.000Z`,
          endUtc: `${todayIso}T10:00:00.000Z`,
        },
        {
          id: "88888888-8888-4888-8888-000000000104",
          empKey: "jeric",
          name: "Day Operations Shift",
          startUtc: `${todayIso}T01:00:00.000Z`,
          endUtc: `${todayIso}T10:00:00.000Z`,
        },
        {
          id: "88888888-8888-4888-8888-000000000105",
          empKey: "employee",
          name: "Night Support Shift (NSD)",
          startUtc: `${todayIso}T13:00:00.000Z`,
          endUtc: `${todayIso}T22:00:00.000Z`,
        },
        {
          id: "88888888-8888-4888-8888-000000000106",
          empKey: "hannah",
          name: "Finance Treasury Day Shift",
          startUtc: `${todayIso}T01:00:00.000Z`,
          endUtc: `${todayIso}T10:00:00.000Z`,
        },
      ];

      const scheduleIdByEmpKey = new Map();
      for (const sch of scheduleSeeds) {
        const empId = empIdByKey.get(sch.empKey);
        const insertedSch = await tx`
          INSERT INTO public.shift_schedules (
            shf_id,
            shf_org_id,
            shf_emp_id,
            shf_pol_id,
            shf_shift_date,
            shf_name,
            shf_iana_timezone,
            shf_start_at_utc,
            shf_end_at_utc,
            shf_meal_start_offset_mins,
            shf_meal_duration_mins,
            shf_meal_is_paid,
            shf_short_break1_offset_mins,
            shf_short_break1_duration_mins,
            shf_short_break2_offset_mins,
            shf_short_break2_duration_mins,
            shf_updated_by_mem_id
          )
          VALUES (
            ${sch.id}::uuid,
            ${orgId}::uuid,
            ${empId}::uuid,
            ${defaultPolId}::uuid,
            ${todayIso}::date,
            ${sch.name},
            'Asia/Manila',
            ${sch.startUtc}::timestamptz,
            ${sch.endUtc}::timestamptz,
            240,
            60,
            false,
            120,
            15,
            390,
            15,
            ${memIdByKey.get("manager")}::uuid
          )
          ON CONFLICT DO NOTHING
          RETURNING shf_id
        `;
        if (insertedSch.length > 0) {
          scheduleIdByEmpKey.set(sch.empKey, insertedSch[0].shf_id);
        } else {
          const existingSch = await tx`
            SELECT shf_id FROM public.shift_schedules
            WHERE shf_org_id = ${orgId}::uuid AND shf_emp_id = ${empId}::uuid
            ORDER BY shf_shift_date DESC
            LIMIT 1
          `;
          if (existingSch.length > 0) {
            scheduleIdByEmpKey.set(sch.empKey, existingSch[0].shf_id);
          }
        }
      }

      // 5. Live attendance_logs & break_logs (ON CONFLICT DO NOTHING for full idempotency)
      const shiftStartToday = new Date(nowUtc.getTime() - 2 * 60 * 60 * 1000).toISOString();
      const breakStartMarco = new Date(nowUtc.getTime() - 6 * 60 * 1000).toISOString();
      const expectedReturnMarco = new Date(nowUtc.getTime() + 9 * 60 * 1000).toISOString();
      const breakStartJeric = new Date(nowUtc.getTime() - 22 * 60 * 1000).toISOString();
      const expectedReturnJeric = new Date(nowUtc.getTime() - 7 * 60 * 1000).toISOString();

      const attendanceSeeds = [
        {
          id: "88888888-8888-4888-8888-000000000201",
          empKey: "admin",
          ouPath: "/hq/",
          shiftDate: todayIso,
          status: "WORKING",
          clockInAt: shiftStartToday,
          clockOutAt: null,
          expectedReturnAt: null,
          nsdMins: 0,
          overbreakMins: 0,
          idemKey: "seed-att-camille-active",
          excFlag: false,
          excType: null,
          excStatus: null,
          excNotes: null,
        },
        {
          id: "88888888-8888-4888-8888-000000000202",
          empKey: "hrbp",
          ouPath: "/hq/operations/",
          shiftDate: todayIso,
          status: "ON_SHORT_BREAK",
          clockInAt: shiftStartToday,
          clockOutAt: null,
          expectedReturnAt: expectedReturnMarco,
          nsdMins: 0,
          overbreakMins: 0,
          idemKey: "seed-att-marco-break",
          excFlag: false,
          excType: null,
          excStatus: null,
          excNotes: null,
        },
        {
          id: "88888888-8888-4888-8888-000000000203",
          empKey: "manager",
          ouPath: "/hq/operations/",
          shiftDate: todayIso,
          status: "WORKING",
          clockInAt: shiftStartToday,
          clockOutAt: null,
          expectedReturnAt: null,
          nsdMins: 0,
          overbreakMins: 0,
          idemKey: "seed-att-rafael-active",
          excFlag: true,
          excType: "LATE_MEAL_START",
          excStatus: "PENDING",
          excNotes:
            "Shift handoff escalation delayed meal start by 18 minutes past the 4th hour. Submitted for owner review (self-approval blocked).",
        },
        {
          id: "88888888-8888-4888-8888-000000000204",
          empKey: "jeric",
          ouPath: "/hq/operations/",
          shiftDate: todayIso,
          status: "OVERBREAK",
          clockInAt: shiftStartToday,
          clockOutAt: null,
          expectedReturnAt: expectedReturnJeric,
          nsdMins: 0,
          overbreakMins: 7,
          idemKey: "seed-att-jeric-overbreak",
          excFlag: true,
          excType: "OVERBREAK_VARIANCE",
          excStatus: "PENDING",
          excNotes:
            "Returned 7 minutes past 15-minute paid rest window due to headset swap; coaching-only note (non-deductible per Labor Code IRR).",
        },
        {
          id: "88888888-8888-4888-8888-000000000205",
          empKey: "employee",
          ouPath: "/hq/operations/",
          shiftDate: yesterdayIso,
          status: "OFF_SHIFT",
          clockInAt: `${yesterdayIso}T13:00:00.000Z`,
          clockOutAt: `${yesterdayIso}T22:00:00.000Z`,
          expectedReturnAt: null,
          nsdMins: 420,
          overbreakMins: 0,
          idemKey: "seed-att-bea-overnight-prev",
          excFlag: true,
          excType: "MISSED_CLOCK_OUT",
          excStatus: "PENDING",
          excNotes:
            "Completed 21:00–06:00 night shift (420m payable NSD); requesting manager verification for badge reader clock-out sync.",
        },
        {
          id: "88888888-8888-4888-8888-000000000206",
          empKey: "hannah",
          ouPath: "/hq/finance/",
          shiftDate: todayIso,
          status: "WORKING",
          clockInAt: shiftStartToday,
          clockOutAt: null,
          expectedReturnAt: null,
          nsdMins: 0,
          overbreakMins: 0,
          idemKey: "seed-att-hannah-finance",
          excFlag: false,
          excType: null,
          excStatus: null,
          excNotes: null,
        },
      ];

      for (const att of attendanceSeeds) {
        await tx`
          INSERT INTO public.attendance_logs (
            att_id,
            att_org_id,
            att_emp_id,
            att_ou_id,
            att_shf_id,
            att_shift_date,
            att_iana_timezone,
            att_presence_status,
            att_clock_in_at,
            att_clock_out_at,
            att_expected_return_at,
            att_nsd_payable_mins,
            att_overbreak_mins,
            att_idempotency_key,
            att_exception_flag,
            att_exception_type,
            att_exception_status,
            att_exception_notes
          )
          VALUES (
            ${att.id}::uuid,
            ${orgId}::uuid,
            ${empIdByKey.get(att.empKey)}::uuid,
            ${ouIdByPath.get(att.ouPath)}::uuid,
            ${scheduleIdByEmpKey.get(att.empKey) ?? null},
            ${att.shiftDate}::date,
            'Asia/Manila',
            ${att.status},
            ${att.clockInAt}::timestamptz,
            ${att.clockOutAt},
            ${att.expectedReturnAt},
            ${att.nsdMins},
            ${att.overbreakMins},
            ${att.idemKey},
            ${att.excFlag},
            ${att.excType},
            ${att.excStatus},
            ${att.excNotes}
          )
          ON CONFLICT DO NOTHING
        `;
      }

      // Active break rows for Marco (ON_SHORT_BREAK) & Jeric (OVERBREAK)
      await tx`
        INSERT INTO public.break_logs (
          brk_id,
          brk_org_id,
          brk_att_id,
          brk_emp_id,
          brk_type,
          brk_is_paid,
          brk_is_duty_free,
          brk_planned_duration_mins,
          brk_started_at,
          brk_ended_at,
          brk_overbreak_mins
        )
        VALUES
          (
            '88888888-8888-4888-8888-000000000301'::uuid,
            ${orgId}::uuid,
            '88888888-8888-4888-8888-000000000202'::uuid,
            ${empIdByKey.get("hrbp")}::uuid,
            'SHORT_BREAK_PAID',
            true,
            true,
            15,
            ${breakStartMarco}::timestamptz,
            NULL,
            0
          ),
          (
            '88888888-8888-4888-8888-000000000302'::uuid,
            ${orgId}::uuid,
            '88888888-8888-4888-8888-000000000204'::uuid,
            ${empIdByKey.get("jeric")}::uuid,
            'SHORT_BREAK_PAID',
            true,
            true,
            15,
            ${breakStartJeric}::timestamptz,
            NULL,
            7
          )
        ON CONFLICT (brk_id) DO NOTHING
      `;

      // 6. Probation templates (PH 180-day statutory tracks + Global + Custom)
      const probationTemplateSeeds = [
        {
          id: "88888888-8888-4888-8888-000000000401",
          code: "PH_1_5_6",
          name: "PH Standard 1-5-6 Statutory Track",
          jurisdiction: "PH",
          maxDurationDays: 180,
          isSystem: true,
          description:
            "Philippine Labor Code Art. 296 standard cadence with Day-30 coaching check-in, Day-90 calibration, and Day-150 formal regularization gate.",
          milestones: [
            { dayOffset: 30, kind: "CHECK_IN", title: "Day-30 Onboarding Check-In" },
            { dayOffset: 90, kind: "CHECK_IN", title: "Day-90 Mid-Probation Calibration" },
            { dayOffset: 150, kind: "FORMAL_EVALUATION", title: "Month-5 Formal Regularization Review" },
          ],
          rubric: [
            {
              criterionCode: "OPS-SLA",
              domain: "Service Quality & SLA Adherence",
              targetMetric: "Maintain >= 95% ticket quality score and accurate handoffs.",
              weightPercent: 40,
            },
            {
              criterionCode: "ATT-REL",
              domain: "Attendance & Shift Punctuality",
              targetMetric: "Zero unexcused absences and consistent break compliance.",
              weightPercent: 30,
            },
            {
              criterionCode: "PRIV-COMP",
              domain: "RA 10173 Privacy & Policy Compliance",
              targetMetric: "Zero unauthorized data disclosure or security policy violations.",
              weightPercent: 30,
            },
          ],
        },
        {
          id: "88888888-8888-4888-8888-000000000402",
          code: "PH_3_5",
          name: "PH Accelerated 3-5 Track",
          jurisdiction: "PH",
          maxDurationDays: 180,
          isSystem: true,
          description:
            "Streamlined Philippine probation cadence with Month-3 formal checkpoint and Month-5 pre-ceiling regularization decision.",
          milestones: [
            { dayOffset: 90, kind: "FORMAL_EVALUATION", title: "Month-3 Formal Checkpoint" },
            { dayOffset: 150, kind: "FORMAL_EVALUATION", title: "Month-5 Final Regularization Review" },
          ],
          rubric: [
            {
              criterionCode: "FIN-ACC",
              domain: "Reconciliation Accuracy & Controls",
              targetMetric: "Zero unreconciled ledger variances across monthly close cycles.",
              weightPercent: 60,
            },
            {
              criterionCode: "COMP-AUD",
              domain: "Statutory & Audit Readiness",
              targetMetric: "100% timely documentation and maker-checker sign-off.",
              weightPercent: 40,
            },
          ],
        },
        {
          id: "88888888-8888-4888-8888-000000000403",
          code: "GLOBAL_30_60_90",
          name: "Global Remote 30-60-90 Track",
          jurisdiction: "GLOBAL",
          maxDurationDays: 90,
          isSystem: true,
          description:
            "90-day global remote onboarding cadence with structured 30/60 check-ins and Day-80 confirmation review.",
          milestones: [
            { dayOffset: 30, kind: "CHECK_IN", title: "30-Day Ramp Check-In" },
            { dayOffset: 60, kind: "CHECK_IN", title: "60-Day Delivery Check-In" },
            { dayOffset: 80, kind: "FORMAL_EVALUATION", title: "90-Day Confirmation Evaluation" },
          ],
          rubric: [
            {
              criterionCode: "DEL-OUT",
              domain: "Async Execution & Delivery",
              targetMetric: "Consistently deliver sprint commitments with clear handoffs.",
              weightPercent: 50,
            },
            {
              criterionCode: "COL-SEC",
              domain: "Security & Team Collaboration",
              targetMetric: "Adhere to security baselines and cross-timezone protocols.",
              weightPercent: 50,
            },
          ],
        },
        {
          id: "88888888-8888-4888-8888-000000000404",
          code: "CUSTOM",
          name: "CebuWave Operations Support Rubric",
          jurisdiction: "PH",
          maxDurationDays: 180,
          isSystem: false,
          description:
            "Editable custom track tailored for CebuWave multi-shift support cohorts.",
          milestones: [
            { dayOffset: 45, kind: "CHECK_IN", title: "Day-45 Nesting Review" },
            { dayOffset: 150, kind: "FORMAL_EVALUATION", title: "Day-150 Regularization Gate" },
          ],
          rubric: [
            {
              criterionCode: "SUP-CSAT",
              domain: "Customer Resolution & CSAT",
              targetMetric: "Sustain >= 92% CSAT across live support channels.",
              weightPercent: 50,
            },
            {
              criterionCode: "SUP-QA",
              domain: "Compliance & QA Rubric",
              targetMetric: "Pass weekly QA audits with zero privacy escalations.",
              weightPercent: 50,
            },
          ],
        },
      ];

      const prbIdByCode = new Map();
      for (const tpl of probationTemplateSeeds) {
        const [tplRow] = await tx`
          INSERT INTO public.probation_templates (
            prb_id,
            prb_org_id,
            prb_code,
            prb_name,
            prb_jurisdiction,
            prb_max_duration_days,
            prb_is_system,
            prb_description,
            prb_milestones_json,
            prb_rubric_criteria_json
          )
          VALUES (
            ${tpl.id}::uuid,
            ${orgId}::uuid,
            ${tpl.code},
            ${tpl.name},
            ${tpl.jurisdiction},
            ${tpl.maxDurationDays},
            ${tpl.isSystem},
            ${tpl.description},
            ${JSON.stringify(tpl.milestones)}::jsonb,
            ${JSON.stringify(tpl.rubric)}::jsonb
          )
          ON CONFLICT (prb_org_id, prb_code) DO UPDATE SET
            prb_name = EXCLUDED.prb_name,
            prb_jurisdiction = EXCLUDED.prb_jurisdiction,
            prb_max_duration_days = EXCLUDED.prb_max_duration_days,
            prb_is_system = EXCLUDED.prb_is_system,
            prb_description = EXCLUDED.prb_description,
            prb_milestones_json = EXCLUDED.prb_milestones_json,
            prb_rubric_criteria_json = EXCLUDED.prb_rubric_criteria_json,
            prb_updated_at = now()
          RETURNING prb_id
        `;
        prbIdByCode.set(tpl.code, tplRow.prb_id);
      }

      // 7. Minimal 201 documents + RA 8792 signed envelopes backing Day-1 sealed standards & Mariwasa extension doc
      const beaEmpId = empIdByKey.get("employee");
      const hannahEmpId = empIdByKey.get("hannah");
      const beaDay1DocId = "88888888-8888-4888-8888-000000000501";
      const beaDay1EsgId = "88888888-8888-4888-8888-000000000511";
      const beaExtDocId = "88888888-8888-4888-8888-000000000502";
      const beaExtEsgId = "88888888-8888-4888-8888-000000000512";
      const hannahDay1DocId = "88888888-8888-4888-8888-000000000503";
      const hannahDay1EsgId = "88888888-8888-4888-8888-000000000513";

      const beaDay1Criteria = {
        templateCode: "PH_1_5_6",
        statutoryBasis:
          "Philippine Labor Code Art. 296 — Day-1 reasonable regularization standards communicated and cryptographically sealed at engagement.",
        passingScorePercent: 80,
        items: probationTemplateSeeds[0].rubric,
      };
      const beaDay1Hash = sha256Hex(beaDay1Criteria);

      const hannahDay1Criteria = {
        templateCode: "PH_3_5",
        statutoryBasis:
          "Philippine Labor Code Art. 296 — Day-1 treasury regularization standards communicated and cryptographically sealed at engagement.",
        passingScorePercent: 80,
        items: probationTemplateSeeds[1].rubric,
      };
      const hannahDay1Hash = sha256Hex(hannahDay1Criteria);

      const beaExtHash = sha256Hex({
        docId: beaExtDocId,
        type: "PROBATION_EXTENSION",
        employeeCode: "CW-007",
        bilateralConsent: true,
      });

      await tx`
        INSERT INTO public.employee_documents (
          doc_id,
          doc_org_id,
          doc_emp_id,
          doc_ou_id,
          doc_title,
          doc_category,
          doc_is_health_spi,
          doc_status,
          doc_av_scan_status,
          doc_retention_class,
          doc_file_name,
          doc_mime_type,
          doc_file_bytes,
          doc_sha256_hash,
          doc_verified_by_mem_id,
          doc_verified_at,
          doc_submitted_at
        )
        VALUES
          (
            ${beaDay1DocId}::uuid,
            ${orgId}::uuid,
            ${beaEmpId}::uuid,
            ${opsOu.ou_id}::uuid,
            'Day-1 Probationary Standards & Notice (CW-007)',
            'DAY1_STANDARDS',
            false,
            'VERIFIED',
            'CLEAN',
            'CIVIL_CONTRACT_4Y',
            'cw-007-day1-standards-sealed.pdf',
            'application/pdf',
            142800,
            ${beaDay1Hash},
            ${memIdByKey.get("admin")}::uuid,
            '2026-07-10T01:30:00.000Z'::timestamptz,
            '2026-07-10T01:15:00.000Z'::timestamptz
          ),
          (
            ${beaExtDocId}::uuid,
            ${orgId}::uuid,
            ${beaEmpId}::uuid,
            ${opsOu.ou_id}::uuid,
            'Bilateral Probation Extension Agreement (Mariwasa Ready · CW-007)',
            'PROBATION_EXTENSION',
            false,
            'VERIFIED',
            'CLEAN',
            'CIVIL_CONTRACT_4Y',
            'cw-007-bilateral-probation-extension.pdf',
            'application/pdf',
            118400,
            ${beaExtHash},
            ${memIdByKey.get("admin")}::uuid,
            '2026-12-10T03:00:00.000Z'::timestamptz,
            '2026-12-10T02:45:00.000Z'::timestamptz
          ),
          (
            ${hannahDay1DocId}::uuid,
            ${orgId}::uuid,
            ${hannahEmpId}::uuid,
            ${finOu.ou_id}::uuid,
            'Day-1 Probationary Standards & Notice (CW-008)',
            'DAY1_STANDARDS',
            false,
            'VERIFIED',
            'CLEAN',
            'CIVIL_CONTRACT_4Y',
            'cw-008-day1-standards-sealed.pdf',
            'application/pdf',
            136200,
            ${hannahDay1Hash},
            ${memIdByKey.get("admin")}::uuid,
            '2026-07-26T02:00:00.000Z'::timestamptz,
            '2026-07-26T01:45:00.000Z'::timestamptz
          )
        ON CONFLICT (doc_id) DO NOTHING
      `;

      await tx`
        INSERT INTO public.esign_envelopes (
          esg_id,
          esg_org_id,
          esg_doc_id,
          esg_emp_id,
          esg_signer_usr_id,
          esg_signer_email,
          esg_status,
          esg_requires_notarization,
          esg_consent_checked,
          esg_typed_signature,
          esg_pdf_sha256_hash,
          esg_signed_at
        )
        VALUES
          (
            ${beaDay1EsgId}::uuid,
            ${orgId}::uuid,
            ${beaDay1DocId}::uuid,
            ${beaEmpId}::uuid,
            ${userIdByKey.get("employee")}::uuid,
            'bea.navarro@cebuwave.example',
            'SIGNED',
            false,
            true,
            'Bea Navarro',
            ${beaDay1Hash},
            '2026-07-10T01:15:00.000Z'::timestamptz
          ),
          (
            ${beaExtEsgId}::uuid,
            ${orgId}::uuid,
            ${beaExtDocId}::uuid,
            ${beaEmpId}::uuid,
            ${userIdByKey.get("employee")}::uuid,
            'bea.navarro@cebuwave.example',
            'SIGNED',
            false,
            true,
            'Bea Navarro',
            ${beaExtHash},
            '2026-12-10T02:45:00.000Z'::timestamptz
          ),
          (
            ${hannahDay1EsgId}::uuid,
            ${orgId}::uuid,
            ${hannahDay1DocId}::uuid,
            ${hannahEmpId}::uuid,
            NULL,
            'hannah.ocampo@cebuwave.example',
            'SIGNED',
            false,
            true,
            'Hannah Ocampo',
            ${hannahDay1Hash},
            '2026-07-26T01:45:00.000Z'::timestamptz
          )
        ON CONFLICT (esg_id) DO NOTHING
      `;

      // 8. Probation plans & evaluations (ON CONFLICT DO NOTHING honors trg_probation_criteria_lock)
      const beaPlanId = "88888888-8888-4888-8888-000000000601";
      const hannahPlanId = "88888888-8888-4888-8888-000000000602";

      await tx`
        INSERT INTO public.probation_plans (
          ppl_id,
          ppl_org_id,
          ppl_emp_id,
          ppl_ou_id,
          ppl_prb_id,
          ppl_actual_start_date,
          ppl_ceiling_days,
          ppl_ceiling_end_date,
          ppl_locked_criteria_json,
          ppl_locked_criteria_sha256,
          ppl_signed_esg_id,
          ppl_locked_at
        )
        VALUES
          (
            ${beaPlanId}::uuid,
            ${orgId}::uuid,
            ${beaEmpId}::uuid,
            ${opsOu.ou_id}::uuid,
            ${prbIdByCode.get("PH_1_5_6")}::uuid,
            '2026-07-10'::date,
            180,
            '2027-01-06'::date,
            ${JSON.stringify(beaDay1Criteria)}::jsonb,
            ${beaDay1Hash},
            ${beaDay1EsgId}::uuid,
            '2026-07-10T01:15:00.000Z'::timestamptz
          ),
          (
            ${hannahPlanId}::uuid,
            ${orgId}::uuid,
            ${hannahEmpId}::uuid,
            ${finOu.ou_id}::uuid,
            ${prbIdByCode.get("PH_3_5")}::uuid,
            '2026-07-26'::date,
            180,
            '2027-01-22'::date,
            ${JSON.stringify(hannahDay1Criteria)}::jsonb,
            ${hannahDay1Hash},
            ${hannahDay1EsgId}::uuid,
            '2026-07-26T01:45:00.000Z'::timestamptz
          )
        ON CONFLICT (ppl_id) DO NOTHING
      `;

      await tx`
        INSERT INTO public.employee_evaluations (
          evl_id,
          evl_org_id,
          evl_ppl_id,
          evl_emp_id,
          evl_day_offset,
          evl_due_date,
          evl_milestone_type,
          evl_title,
          evl_reviewer_mem_id,
          evl_manager_recommendation,
          evl_score_percent,
          evl_supervisor_notes,
          evl_submitted_at
        )
        VALUES
          (
            '88888888-8888-4888-8888-000000000611'::uuid,
            ${orgId}::uuid,
            ${beaPlanId}::uuid,
            ${beaEmpId}::uuid,
            30,
            '2026-08-09'::date,
            'CHECK_IN',
            'Day-30 Onboarding Check-In',
            ${memIdByKey.get("manager")}::uuid,
            'PASS',
            88,
            'Completed onboarding tools ramp and shadowed Northstar escalation queues cleanly.',
            '2026-08-08T06:00:00.000Z'::timestamptz
          ),
          (
            '88888888-8888-4888-8888-000000000612'::uuid,
            ${orgId}::uuid,
            ${beaPlanId}::uuid,
            ${beaEmpId}::uuid,
            90,
            '2026-10-08'::date,
            'CHECK_IN',
            'Day-90 Mid-Probation Calibration',
            ${memIdByKey.get("manager")}::uuid,
            'PASS',
            91,
            'Sustained 96.4% SLA adherence with zero RA 10173 privacy exceptions.',
            '2026-10-07T07:30:00.000Z'::timestamptz
          ),
          (
            '88888888-8888-4888-8888-000000000613'::uuid,
            ${orgId}::uuid,
            ${beaPlanId}::uuid,
            ${beaEmpId}::uuid,
            150,
            '2026-12-07'::date,
            'FORMAL_EVALUATION',
            'Month-5 Formal Regularization Review',
            ${memIdByKey.get("manager")}::uuid,
            NULL,
            NULL,
            NULL,
            NULL
          ),
          (
            '88888888-8888-4888-8888-000000000621'::uuid,
            ${orgId}::uuid,
            ${hannahPlanId}::uuid,
            ${hannahEmpId}::uuid,
            90,
            '2026-10-24'::date,
            'FORMAL_EVALUATION',
            'Month-3 Formal Checkpoint',
            ${memIdByKey.get("owner")}::uuid,
            'PASS',
            92,
            'Zero ledger reconciliation discrepancies across Q3 treasury close.',
            '2026-10-23T08:00:00.000Z'::timestamptz
          ),
          (
            '88888888-8888-4888-8888-000000000622'::uuid,
            ${orgId}::uuid,
            ${hannahPlanId}::uuid,
            ${hannahEmpId}::uuid,
            150,
            '2026-12-23'::date,
            'FORMAL_EVALUATION',
            'Month-5 Final Regularization Review',
            ${memIdByKey.get("owner")}::uuid,
            NULL,
            NULL,
            NULL,
            NULL
          )
        ON CONFLICT (evl_id) DO NOTHING
      `;

      // 9. Security incidents (RA 10173 NPC Circular 16-03 + ASIR)
      const inc1Id = "88888888-8888-4888-8888-000000000701";
      const inc2Id = "88888888-8888-4888-8888-000000000702";
      const inc1Discovered = new Date(nowUtc.getTime() - 18 * 60 * 60 * 1000).toISOString();
      const inc1Due72h = new Date(nowUtc.getTime() + 54 * 60 * 60 * 1000).toISOString();
      const inc1Due5d = new Date(nowUtc.getTime() + 102 * 60 * 60 * 1000).toISOString();

      await tx`
        INSERT INTO public.security_incidents (
          inc_id,
          inc_org_id,
          inc_ref_code,
          inc_title,
          inc_description,
          inc_status,
          inc_impact_confidentiality,
          inc_impact_integrity,
          inc_impact_availability,
          inc_involves_spi,
          inc_affected_subjects_count,
          inc_is_notifiable_breach,
          inc_discovered_at,
          inc_npc_72h_due_at,
          inc_npc_5d_full_due_at,
          inc_remediation_summary,
          inc_reporting_year,
          inc_created_by_mem_id
        )
        VALUES
          (
            ${inc1Id}::uuid,
            ${orgId}::uuid,
            'INC-2026-001',
            'Misrouted Pre-Employment Medical Summary Attachment',
            'An HR coordinator attached a password-protected PEME clearance summary to an internal Ops thread instead of the isolated 201 Vault. Thread purged within 11 minutes; DPO investigating access logs for 72-hour NPC notification.',
            'INVESTIGATING',
            true,
            false,
            false,
            true,
            4,
            true,
            ${inc1Discovered}::timestamptz,
            ${inc1Due72h}::timestamptz,
            ${inc1Due5d}::timestamptz,
            'Attachment purged, participant access logs captured, and DPO preparing NPC DBNMS initial notification.',
            2026,
            ${memIdByKey.get("admin")}::uuid
          ),
          (
            ${inc2Id}::uuid,
            ${orgId}::uuid,
            'INC-2026-002',
            'Transient Floor Presence Polling Delay (14 Minutes)',
            'Scheduled network router failover delayed outbound floor presence status updates for 14 minutes with zero unauthorized data access or data corruption.',
            'CONTAINED',
            false,
            false,
            true,
            false,
            0,
            false,
            '2026-11-14T04:15:00.000Z'::timestamptz,
            '2026-11-17T04:15:00.000Z'::timestamptz,
            '2026-11-19T04:15:00.000Z'::timestamptz,
            'Redundant failover route restored; logged for Annual Security Incident Report (ASIR) completeness.',
            2026,
            ${memIdByKey.get("admin")}::uuid
          )
        ON CONFLICT (inc_org_id, inc_ref_code) DO NOTHING
      `;

      // 10. DB-backed outbox_jobs (7-key SPI-stripped presence webhook + DPO incident alert)
      const presenceOutboxPayload = {
        provider: "MS_TEAMS",
        endpointHost: "chat-relay.cebuwave.example",
        eventType: "OVERBREAK_ALERT",
        dto: {
          eventType: "OVERBREAK_ALERT",
          orgId,
          employeeCode: "CW-006",
          displayName: "Jeric Bautista",
          orgUnitName: "Operations Division",
          status: "OVERBREAK",
          timestampUtc: breakStartJeric,
        },
      };

      const dpoOutboxPayload = {
        inc_id: inc1Id,
        inc_ref_code: "INC-2026-001",
        endpoint_host: "dpo-alerts.cebuwave.example",
        involves_spi: true,
        is_notifiable_breach: true,
        npc_72h_due_at: inc1Due72h,
        sla_minutes: 15,
      };

      await tx`
        INSERT INTO public.outbox_jobs (
          obx_id,
          obx_org_id,
          obx_job_type,
          obx_idempotency_key,
          obx_status,
          obx_payload_json,
          obx_attempt_count,
          obx_max_attempts,
          obx_completed_at
        )
        VALUES
          (
            '88888888-8888-4888-8888-000000000801'::uuid,
            ${orgId}::uuid,
            'PRESENCE_WEBHOOK_DISPATCH',
            'seed-obx-presence-overbreak-cw006',
            'COMPLETED',
            ${JSON.stringify(presenceOutboxPayload)}::jsonb,
            1,
            5,
            now()
          ),
          (
            '88888888-8888-4888-8888-000000000802'::uuid,
            ${orgId}::uuid,
            'SECURITY_INCIDENT_DPO_ALERT',
            'seed-obx-dpo-alert-inc-2026-001',
            'COMPLETED',
            ${JSON.stringify(dpoOutboxPayload)}::jsonb,
            1,
            5,
            now()
          )
        ON CONFLICT (obx_idempotency_key) DO NOTHING
      `;

      // 11. Initial immutable audit_logs rows (ON CONFLICT DO NOTHING honors trg_audit_logs_immutable)
      const seedAudits = [
        {
          id: "88888888-8888-4888-8888-000000000901",
          usrId: userIdByKey.get("owner"),
          memId: memIdByKey.get("owner"),
          actorType: "HUMAN",
          action: "ORG_SETUP_INITIALIZED",
          table: "organizations",
          entityId: orgId,
          ouId: hqOu.ou_id,
          after: {
            orgName: "CebuWave Operations Inc.",
            emailPolicy: "CORPORATE_DOMAIN_ONLY",
            verifiedDomain: "cebuwave.example",
            summary:
              "Initialized CebuWave Operations Inc. with verified corporate domain and 3 org_units.",
          },
        },
        {
          id: "88888888-8888-4888-8888-000000000902",
          usrId: userIdByKey.get("owner"),
          memId: memIdByKey.get("owner"),
          actorType: "HUMAN",
          action: "SHIFT_POLICY_UPDATED",
          table: "shift_policies",
          entityId: defaultPolId,
          ouId: hqOu.ou_id,
          after: {
            polName: "Day Operations Shift (09:00–18:00)",
            mealMinMins: 60,
            shortBreakMins: 15,
            summary:
              "Configured Labor Code Art. 85/86 compliant default shift policy and SPI-stripped presence webhook.",
          },
        },
        {
          id: "88888888-8888-4888-8888-000000000903",
          usrId: userIdByKey.get("admin"),
          memId: memIdByKey.get("admin"),
          actorType: "HUMAN",
          action: "SECURITY_INCIDENT_LOGGED",
          table: "security_incidents",
          entityId: inc1Id,
          ouId: opsOu.ou_id,
          after: {
            incRefCode: "INC-2026-001",
            involvesSpi: true,
            isNotifiableBreach: true,
            summary:
              "Logged INC-2026-001 (notifiable SPI breach) and triggered <15m DPO/Owner outbox alert.",
          },
        },
      ];

      for (const aud of seedAudits) {
        const hash = sha256Hex({
          orgId,
          action: aud.action,
          entityTable: aud.table,
          entityId: aud.entityId,
          after: aud.after,
        });
        await tx`
          INSERT INTO public.audit_logs (
            aud_id,
            aud_org_id,
            aud_actor_usr_id,
            aud_actor_mem_id,
            aud_actor_type,
            aud_is_superadmin,
            aud_action,
            aud_entity_table,
            aud_entity_id,
            aud_ou_id,
            aud_outcome,
            aud_ip_address,
            aud_user_agent,
            aud_after_json,
            aud_payload_sha256
          )
          VALUES (
            ${aud.id}::uuid,
            ${orgId}::uuid,
            ${aud.usrId}::uuid,
            ${aud.memId}::uuid,
            ${aud.actorType},
            false,
            ${aud.action},
            ${aud.table},
            ${aud.entityId},
            ${aud.ouId}::uuid,
            'ALLOWED',
            '127.0.0.1',
            'loombrace-dev-seeder',
            ${JSON.stringify(aud.after)}::jsonb,
            ${hash}
          )
          ON CONFLICT (aud_id) DO NOTHING
        `;
      }

      // 12. Pass 4B: Document Templates, 201 Vault & PEME SPI Docs, Retention/Hold Docs,
      // Pre-Boarding Day-1 Envelopes, and SPI-Stripped IT Provisioning Ticket
      const documentTemplateSeeds = [
        {
          id: "88888888-8888-4888-8888-000000001001",
          code: "TPL-GOV-SSS-E1",
          version: "v2026.1",
          title: "SSS E-1 & Contribution Registration Copy",
          category: "GOV_SSS",
          retention: "SSS_CONTRIBUTION_20Y",
          isHealthSpi: false,
          requiresEsign: false,
          requiresNotarization: false,
          body: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001002",
          code: "TPL-TAX-BIR-1902",
          version: "v2026.1",
          title: "BIR Form 1902 / TIN Registration Copy",
          category: "GOV_TIN_BIR1902",
          retention: "TAX_BIR_5Y",
          isHealthSpi: false,
          requiresEsign: false,
          requiresNotarization: false,
          body: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001003",
          code: "TPL-TAX-BIR-2316",
          version: "v2026.1",
          title: "BIR Form 2316 Certificate of Compensation",
          category: "GOV_BIR2316",
          retention: "TAX_BIR_5Y",
          isHealthSpi: false,
          requiresEsign: false,
          requiresNotarization: false,
          body: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001004",
          code: "TPL-CLR-NBI",
          version: "v2026.1",
          title: "NBI Clearance Copy",
          category: "GOV_NBI",
          retention: "LABOR_DOLE_3Y",
          isHealthSpi: false,
          requiresEsign: false,
          requiresNotarization: false,
          body: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001005",
          code: "TPL-HEALTH-PEME-NIGHT",
          version: "v2026.1",
          title: "Pre-Employment Medical Examination (PEME) Certificate",
          category: "HEALTH_PEME",
          retention: "LABOR_DOLE_3Y",
          isHealthSpi: true,
          requiresEsign: false,
          requiresNotarization: false,
          body: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001006",
          code: "TPL-PRE-EMP-CONTRACT",
          version: "v2026.1",
          title: "Employment Contract",
          category: "CONTRACT_OFFER",
          retention: "CIVIL_CONTRACT_4Y",
          isHealthSpi: false,
          requiresEsign: true,
          requiresNotarization: false,
          body:
            "EMPLOYMENT AGREEMENT — {{org_name}}\n\nExecuted between {{org_name}} and {{employee_name}}, residing at {{residential_address}}, for {{job_title}} effective {{start_date}}.\nEmergency Contact: {{emergency_contact}}.\nExecuted pursuant to RA 8792 with SHA-256 archival.",
        },
        {
          id: "88888888-8888-4888-8888-000000001007",
          code: "TPL-EMP-PROB-DAY1",
          version: "v2026.1",
          title: "Day-1 Regularization Standards",
          category: "DAY1_STANDARDS",
          retention: "CIVIL_CONTRACT_4Y",
          isHealthSpi: false,
          requiresEsign: true,
          requiresNotarization: false,
          body:
            "DAY-1 REGULARIZATION STANDARDS ACKNOWLEDGMENT (LABOR CODE ART. 296)\n\nCandidate: {{employee_name}} · Role: {{job_title}} · Start Date: {{start_date}} · Organization: {{org_name}}\n\n{{regularization_criteria}}",
        },
        {
          id: "88888888-8888-4888-8888-000000001008",
          code: "TPL-PRE-PRIVACY-CONSENT",
          version: "v2026.2",
          title: "RA 10173 Privacy & Data Processing Consent",
          category: "PRIVACY_CONSENT",
          retention: "CIVIL_CONTRACT_4Y",
          isHealthSpi: false,
          requiresEsign: true,
          requiresNotarization: false,
          body:
            "RA 10173 PRIVACY & DATA PROCESSING CONSENT (NPC ADVISORY 2025-02)\n\nData Subject: {{employee_name}} · Address: {{residential_address}} · Emergency Contact: {{emergency_contact}}\nController: {{org_name}} · PEME Health SPI isolated under RA 10173 Sec. 26(b).",
        },
        {
          id: "88888888-8888-4888-8888-000000001009",
          code: "TPL-PRE-NDA-IP",
          version: "v2026.1",
          title: "Confidentiality & IP Assignment",
          category: "NDA_IP",
          retention: "CIVIL_CONTRACT_4Y",
          isHealthSpi: false,
          requiresEsign: true,
          requiresNotarization: false,
          body:
            "CONFIDENTIALITY, DATA SECURITY & IP ASSIGNMENT AGREEMENT\n\nExecuted by {{employee_name}} ({{residential_address}}) as {{job_title}} with {{org_name}}, effective {{start_date}}.",
        },
        {
          id: "88888888-8888-4888-8888-000000001010",
          code: "TPL-NOTARIZED-SPA-UNDERTAKING",
          version: "v2026.1",
          title: "Special Power of Attorney / Sworn Undertaking (Tier-2 ENF)",
          category: "NOTARIZED_ENF_DOC",
          retention: "CIVIL_CONTRACT_4Y",
          isHealthSpi: false,
          requiresEsign: false,
          requiresNotarization: true,
          body:
            "SPECIAL POWER OF ATTORNEY & SWORN UNDERTAKING (TIER-2 NOTARIZATION REQUIRED)\n\nGoverned by SC A.M. No. 24-10-14-SC. Native Tier-1 RA 8792 e-sign is permanently disabled.",
        },
      ];

      const docTplIdByCode = new Map();
      for (const tpl of documentTemplateSeeds) {
        const [row] = await tx`
          INSERT INTO public.document_templates (
            tpl_id,
            tpl_org_id,
            tpl_code,
            tpl_version,
            tpl_title,
            tpl_jurisdiction,
            tpl_doc_category,
            tpl_retention_class,
            tpl_is_health_spi,
            tpl_requires_esign,
            tpl_requires_notarization,
            tpl_body_markdown,
            tpl_is_system,
            tpl_is_active
          )
          VALUES (
            ${tpl.id}::uuid,
            ${orgId}::uuid,
            ${tpl.code},
            ${tpl.version},
            ${tpl.title},
            'PH',
            ${tpl.category},
            ${tpl.retention},
            ${tpl.isHealthSpi},
            ${tpl.requiresEsign},
            ${tpl.requiresNotarization},
            ${tpl.body},
            true,
            true
          )
          ON CONFLICT (tpl_org_id, tpl_code, tpl_version) DO UPDATE SET
            tpl_title = EXCLUDED.tpl_title,
            tpl_body_markdown = EXCLUDED.tpl_body_markdown,
            tpl_is_active = true,
            tpl_updated_at = now()
          RETURNING tpl_id
        `;
        docTplIdByCode.set(tpl.code, row.tpl_id);
      }

      const jericEmpId = empIdByKey.get("jeric");
      const katrinaEmpId = empIdByKey.get("preboarding");
      const katrinaUsrId = userIdByKey.get("preboarding");
      const beaUsrId = userIdByKey.get("employee");

      const pass4bDocs = [
        // Bea Navarro (Ops OU): PEME SPI, SSS, OSH Policy, Unsigned Tier-1 NDA, Tier-2 ENF
        {
          id: "88888888-8888-4888-8888-000000001101",
          empId: beaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-HEALTH-PEME-NIGHT",
          title: "Pre-Employment Medical Examination (PEME) — Bea Navarro",
          category: "HEALTH_PEME",
          status: "SUBMITTED",
          av: "CLEAN",
          retention: "LABOR_DOLE_3Y",
          retentionUntil: "2029-12-31",
          fileName: "bea-peme-clinic-clearance.pdf",
          mimeType: "application/pdf",
          fileBytes: 618420,
          sha256: sha256Hex({ doc: "bea-peme-clinic-clearance" }),
          storageKey: `tenants/${orgId}/employees/${beaEmpId}/docs/88888888-8888-4888-8888-000000001101/bea-peme-clinic-clearance.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001102",
          empId: beaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-GOV-SSS-E1",
          title: "SSS E-1 & Contribution Registration — Bea Navarro",
          category: "GOV_SSS",
          status: "VERIFIED",
          av: "CLEAN",
          retention: "SSS_CONTRIBUTION_20Y",
          retentionUntil: "2046-12-31",
          fileName: "bea-sss-e1.pdf",
          mimeType: "application/pdf",
          fileBytes: 421000,
          sha256: sha256Hex({ doc: "bea-sss-e1" }),
          storageKey: `tenants/${orgId}/employees/${beaEmpId}/docs/88888888-8888-4888-8888-000000001102/bea-sss-e1.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001103",
          empId: beaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-PRE-NDA-IP",
          title: "Confidentiality & IP Assignment — Bea Navarro",
          category: "NDA_IP",
          status: "PENDING",
          av: "PENDING",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2030-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001104",
          empId: beaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-NOTARIZED-SPA-UNDERTAKING",
          title: "Sworn Undertaking & Quitclaim Reference (Tier-2 ENF) — Bea Navarro",
          category: "NOTARIZED_ENF_DOC",
          status: "PENDING",
          av: "PENDING",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2030-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        // Jeric Bautista (Ops OU): Quarantined INFECTED test row
        {
          id: "88888888-8888-4888-8888-000000001105",
          empId: jericEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-CLR-NBI",
          title: "NBI Clearance Upload (Quarantined) — Jeric Bautista",
          category: "GOV_NBI",
          status: "SUBMITTED",
          av: "INFECTED",
          retention: "LABOR_DOLE_3Y",
          retentionUntil: "2029-12-31",
          fileName: "jeric-nbi-quarantined.pdf",
          mimeType: "application/pdf",
          fileBytes: 204800,
          sha256: sha256Hex({ doc: "jeric-nbi-quarantined" }),
          storageKey: `tenants/${orgId}/employees/${jericEmpId}/docs/88888888-8888-4888-8888-000000001105/jeric-nbi-quarantined.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: "Quarantined by malware signature scanner; download and verification blocked.",
        },
        // Hannah Ocampo (Finance OU): PEME SPI + BIR 2316 (for Scoped Ops HRBP 403 wall testing)
        {
          id: "88888888-8888-4888-8888-000000001106",
          empId: hannahEmpId,
          ouId: finOu.ou_id,
          tplCode: "TPL-HEALTH-PEME-NIGHT",
          title: "Pre-Employment Medical Examination (PEME) — Hannah Ocampo",
          category: "HEALTH_PEME",
          status: "VERIFIED",
          av: "CLEAN",
          retention: "LABOR_DOLE_3Y",
          retentionUntil: "2029-12-31",
          fileName: "hannah-peme-medical.pdf",
          mimeType: "application/pdf",
          fileBytes: 512000,
          sha256: sha256Hex({ doc: "hannah-peme-medical" }),
          storageKey: `tenants/${orgId}/employees/${hannahEmpId}/docs/88888888-8888-4888-8888-000000001106/hannah-peme-medical.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001107",
          empId: hannahEmpId,
          ouId: finOu.ou_id,
          tplCode: "TPL-TAX-BIR-2316",
          title: "BIR Form 2316 — Hannah Ocampo",
          category: "GOV_BIR2316",
          status: "SUBMITTED",
          av: "CLEAN",
          retention: "TAX_BIR_5Y",
          retentionUntil: "2031-12-31",
          fileName: "hannah-bir-2316.pdf",
          mimeType: "application/pdf",
          fileBytes: 498000,
          sha256: sha256Hex({ doc: "hannah-bir-2316" }),
          storageKey: `tenants/${orgId}/employees/${hannahEmpId}/docs/88888888-8888-4888-8888-000000001107/hannah-bir-2316.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        // Lourdes Pascual (CW-010, Separated 2022-05-15): 4-Tier Retention & Legal Hold Showcase
        {
          id: "88888888-8888-4888-8888-000000001108",
          empId: lourdesEmp.emp_id,
          ouId: opsOu.ou_id,
          tplCode: "TPL-PRE-EMP-CONTRACT",
          title: "Employment Contract (Expired 4Y Civil Retention) — Lourdes Pascual",
          category: "CONTRACT_OFFER",
          status: "VERIFIED",
          av: "CLEAN",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2026-05-15",
          fileName: "lourdes-employment-contract.pdf",
          mimeType: "application/pdf",
          fileBytes: 388000,
          sha256: sha256Hex({ doc: "lourdes-employment-contract" }),
          storageKey: `tenants/${orgId}/employees/${lourdesEmp.emp_id}/docs/88888888-8888-4888-8888-000000001108/lourdes-employment-contract.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001109",
          empId: lourdesEmp.emp_id,
          ouId: opsOu.ou_id,
          tplCode: "TPL-CLR-NBI",
          title: "DOLE Employment Clearance (Expired + Active Legal Hold) — Lourdes Pascual",
          category: "GOV_NBI",
          status: "VERIFIED",
          av: "CLEAN",
          retention: "LABOR_DOLE_3Y",
          retentionUntil: "2025-05-15",
          fileName: "lourdes-dole-clearance.pdf",
          mimeType: "application/pdf",
          fileBytes: 312000,
          sha256: sha256Hex({ doc: "lourdes-dole-clearance" }),
          storageKey: `tenants/${orgId}/employees/${lourdesEmp.emp_id}/docs/88888888-8888-4888-8888-000000001109/lourdes-dole-clearance.pdf`,
          legalHold: true,
          legalHoldReason: "Active DOLE Region VII labor standards verification docket #2026-CEB-041.",
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001110",
          empId: lourdesEmp.emp_id,
          ouId: opsOu.ou_id,
          tplCode: "TPL-TAX-BIR-2316",
          title: "BIR Form 2316 (5Y Tax Retention Active) — Lourdes Pascual",
          category: "GOV_BIR2316",
          status: "VERIFIED",
          av: "CLEAN",
          retention: "TAX_BIR_5Y",
          retentionUntil: "2027-12-31",
          fileName: "lourdes-bir-2316.pdf",
          mimeType: "application/pdf",
          fileBytes: 294000,
          sha256: sha256Hex({ doc: "lourdes-bir-2316" }),
          storageKey: `tenants/${orgId}/employees/${lourdesEmp.emp_id}/docs/88888888-8888-4888-8888-000000001110/lourdes-bir-2316.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001111",
          empId: lourdesEmp.emp_id,
          ouId: opsOu.ou_id,
          tplCode: "TPL-GOV-SSS-E1",
          title: "SSS Contribution Ledger (20Y RA 11199 Retention) — Lourdes Pascual",
          category: "GOV_SSS",
          status: "VERIFIED",
          av: "CLEAN",
          retention: "SSS_CONTRIBUTION_20Y",
          retentionUntil: "2042-05-15",
          fileName: "lourdes-sss-e1.pdf",
          mimeType: "application/pdf",
          fileBytes: 276000,
          sha256: sha256Hex({ doc: "lourdes-sss-e1" }),
          storageKey: `tenants/${orgId}/employees/${lourdesEmp.emp_id}/docs/88888888-8888-4888-8888-000000001111/lourdes-sss-e1.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        // Katrina Morales (PRE_BOARDING, Ops OU): 4 Checklist Slots + 4 Tier-1 Day-1 Docs + 1 Tier-2 ENF
        {
          id: "88888888-8888-4888-8888-000000001112",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-TAX-BIR-1902",
          title: "BIR Form 1902 / TIN Registration Copy",
          category: "GOV_TIN_BIR1902",
          status: "NEEDS_RESUBMISSION",
          av: "CLEAN",
          retention: "TAX_BIR_5Y",
          retentionUntil: "2031-12-31",
          fileName: "katrina-bir-1902-cropped.jpg",
          mimeType: "image/jpeg",
          fileBytes: 412000,
          sha256: sha256Hex({ doc: "katrina-bir-1902-cropped" }),
          storageKey: `tenants/${orgId}/employees/${katrinaEmpId}/docs/88888888-8888-4888-8888-000000001112/katrina-bir-1902-cropped.jpg`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: "Taxpayer signature and BIR RDO receiving stamp are cropped along the bottom edge. Please re-upload a clear full-page PDF, PNG, or JPEG.",
        },
        {
          id: "88888888-8888-4888-8888-000000001113",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-CLR-NBI",
          title: "NBI Clearance Copy",
          category: "GOV_NBI",
          status: "PENDING",
          av: "PENDING",
          retention: "LABOR_DOLE_3Y",
          retentionUntil: "2029-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001114",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-HEALTH-PEME-NIGHT",
          title: "Pre-Employment Medical Examination (PEME) Certificate",
          category: "HEALTH_PEME",
          status: "PENDING",
          av: "PENDING",
          retention: "LABOR_DOLE_3Y",
          retentionUntil: "2029-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001115",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-GOV-SSS-E1",
          title: "SSS E-1 & Contribution Registration Copy",
          category: "GOV_SSS",
          status: "VERIFIED",
          av: "CLEAN",
          retention: "SSS_CONTRIBUTION_20Y",
          retentionUntil: "2046-12-31",
          fileName: "katrina-sss-e1.pdf",
          mimeType: "application/pdf",
          fileBytes: 345000,
          sha256: sha256Hex({ doc: "katrina-sss-e1" }),
          storageKey: `tenants/${orgId}/employees/${katrinaEmpId}/docs/88888888-8888-4888-8888-000000001115/katrina-sss-e1.pdf`,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001116",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-PRE-EMP-CONTRACT",
          title: "Employment Contract",
          category: "CONTRACT_OFFER",
          status: "PENDING",
          av: "PENDING",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2030-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001117",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-EMP-PROB-DAY1",
          title: "Day-1 Regularization Standards",
          category: "DAY1_STANDARDS",
          status: "PENDING",
          av: "PENDING",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2030-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001118",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-PRE-PRIVACY-CONSENT",
          title: "RA 10173 Privacy & Data Processing Consent",
          category: "PRIVACY_CONSENT",
          status: "PENDING",
          av: "PENDING",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2030-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001119",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-PRE-NDA-IP",
          title: "Confidentiality & IP Assignment",
          category: "NDA_IP",
          status: "PENDING",
          av: "PENDING",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2030-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
        {
          id: "88888888-8888-4888-8888-000000001120",
          empId: katrinaEmpId,
          ouId: opsOu.ou_id,
          tplCode: "TPL-NOTARIZED-SPA-UNDERTAKING",
          title: "Special Power of Attorney / Sworn Undertaking",
          category: "NOTARIZED_ENF_DOC",
          status: "PENDING",
          av: "PENDING",
          retention: "CIVIL_CONTRACT_4Y",
          retentionUntil: "2030-12-31",
          fileName: null,
          mimeType: null,
          fileBytes: null,
          sha256: null,
          storageKey: null,
          legalHold: false,
          legalHoldReason: null,
          rejectionReason: null,
        },
      ];

      const cleanStorageSeedDocs = [];

      for (const doc of pass4bDocs) {
        const isHealthSpi = doc.category === "HEALTH_PEME";
        const isCleanSeededBinary =
          doc.av === "CLEAN" &&
          Boolean(doc.storageKey) &&
          Boolean(doc.fileName) &&
          (doc.mimeType === "application/pdf" || doc.mimeType === "image/jpeg");

        let effectiveFileBytes = doc.fileBytes;
        let effectiveSha256 = doc.sha256;

        if (isCleanSeededBinary) {
          const binaryBuffer =
            doc.mimeType === "image/jpeg"
              ? buildDecodableSeedJpegBuffer(doc)
              : buildRenderableSeedPdfBuffer(doc);
          effectiveFileBytes = binaryBuffer.byteLength;
          effectiveSha256 = sha256BufferHex(binaryBuffer);
          cleanStorageSeedDocs.push({
            id: doc.id,
            storageKey: doc.storageKey,
            mimeType: doc.mimeType,
            fileName: doc.fileName,
            buffer: binaryBuffer,
            byteLength: effectiveFileBytes,
            sha256: effectiveSha256,
          });
        }

        await tx`
          INSERT INTO public.employee_documents (
            doc_id,
            doc_org_id,
            doc_emp_id,
            doc_ou_id,
            doc_tpl_id,
            doc_title,
            doc_category,
            doc_is_health_spi,
            doc_status,
            doc_av_scan_status,
            doc_retention_class,
            doc_retention_until,
            doc_storage_object_key,
            doc_file_name,
            doc_mime_type,
            doc_file_bytes,
            doc_sha256_hash,
            doc_legal_hold,
            doc_legal_hold_reason,
            doc_legal_hold_set_by_mem_id,
            doc_legal_hold_set_at,
            doc_rejection_reason,
            doc_verified_by_mem_id,
            doc_verified_at,
            doc_submitted_at
          )
          VALUES (
            ${doc.id}::uuid,
            ${orgId}::uuid,
            ${doc.empId}::uuid,
            ${doc.ouId}::uuid,
            ${docTplIdByCode.get(doc.tplCode) ?? null}::uuid,
            ${doc.title},
            ${doc.category},
            ${isHealthSpi},
            ${doc.status},
            ${doc.av},
            ${doc.retention},
            ${doc.retentionUntil}::date,
            ${doc.storageKey},
            ${doc.fileName},
            ${doc.mimeType},
            ${effectiveFileBytes},
            ${effectiveSha256},
            ${doc.legalHold},
            ${doc.legalHoldReason},
            ${doc.legalHold ? memIdByKey.get("admin") : null}::uuid,
            ${doc.legalHold ? "2026-04-01T00:00:00.000Z" : null}::timestamptz,
            ${doc.rejectionReason},
            ${doc.status === "VERIFIED" ? memIdByKey.get("admin") : null}::uuid,
            ${doc.status === "VERIFIED" ? "2026-06-01T00:00:00.000Z" : null}::timestamptz,
            ${doc.fileName ? "2026-06-01T00:00:00.000Z" : null}::timestamptz
          )
          ON CONFLICT (doc_id) DO NOTHING
        `;
      }

      // Seed active esign_envelopes for Bea Navarro & Katrina Morales
      const pass4bEnvelopes = [
        {
          id: "88888888-8888-4888-8888-000000001201",
          docId: "88888888-8888-4888-8888-000000001103",
          empId: beaEmpId,
          usrId: beaUsrId,
          email: "bea.navarro@cebuwave.example",
          requiresNotarization: false,
          renderedBody:
            "CONFIDENTIALITY, DATA SECURITY & IP ASSIGNMENT AGREEMENT — Executed by Bea Navarro with CebuWave Operations Inc.",
        },
        {
          id: "88888888-8888-4888-8888-000000001202",
          docId: "88888888-8888-4888-8888-000000001104",
          empId: beaEmpId,
          usrId: beaUsrId,
          email: "bea.navarro@cebuwave.example",
          requiresNotarization: true,
          renderedBody:
            "SWORN UNDERTAKING (TIER-2 ENF REQUIRED under SC A.M. No. 24-10-14-SC) — Native RA 8792 e-sign disabled.",
        },
        {
          id: "88888888-8888-4888-8888-000000001203",
          docId: "88888888-8888-4888-8888-000000001116",
          empId: katrinaEmpId,
          usrId: katrinaUsrId,
          email: "katrina.morales@personal-mail.example",
          requiresNotarization: false,
          renderedBody:
            "EMPLOYMENT AGREEMENT — CebuWave Operations Inc. & Katrina Morales (Incoming Operations Specialist, effective 2026-12-20).",
        },
        {
          id: "88888888-8888-4888-8888-000000001204",
          docId: "88888888-8888-4888-8888-000000001117",
          empId: katrinaEmpId,
          usrId: katrinaUsrId,
          email: "katrina.morales@personal-mail.example",
          requiresNotarization: false,
          renderedBody:
            "DAY-1 REGULARIZATION STANDARDS (Labor Code Art. 296) — Candidate: Katrina Morales · CebuWave Operations Inc.",
        },
        {
          id: "88888888-8888-4888-8888-000000001205",
          docId: "88888888-8888-4888-8888-000000001118",
          empId: katrinaEmpId,
          usrId: katrinaUsrId,
          email: "katrina.morales@personal-mail.example",
          requiresNotarization: false,
          renderedBody:
            "RA 10173 PRIVACY & DATA PROCESSING CONSENT (NPC Advisory 2025-02) — Data Subject: Katrina Morales · CebuWave Operations Inc.",
        },
        {
          id: "88888888-8888-4888-8888-000000001206",
          docId: "88888888-8888-4888-8888-000000001119",
          empId: katrinaEmpId,
          usrId: katrinaUsrId,
          email: "katrina.morales@personal-mail.example",
          requiresNotarization: false,
          renderedBody:
            "CONFIDENTIALITY & IP ASSIGNMENT AGREEMENT — Executed by Katrina Morales with CebuWave Operations Inc.",
        },
        {
          id: "88888888-8888-4888-8888-000000001207",
          docId: "88888888-8888-4888-8888-000000001120",
          empId: katrinaEmpId,
          usrId: katrinaUsrId,
          email: "katrina.morales@personal-mail.example",
          requiresNotarization: true,
          renderedBody:
            "SPECIAL POWER OF ATTORNEY / SWORN UNDERTAKING — Tier-2 ENF Notarization Required under SC A.M. No. 24-10-14-SC.",
        },
      ];

      for (const env of pass4bEnvelopes) {
        await tx`
          INSERT INTO public.esign_envelopes (
            esg_id,
            esg_org_id,
            esg_doc_id,
            esg_emp_id,
            esg_signer_usr_id,
            esg_signer_email,
            esg_status,
            esg_requires_notarization,
            esg_consent_checked,
            esg_rendered_body_snapshot
          )
          VALUES (
            ${env.id}::uuid,
            ${orgId}::uuid,
            ${env.docId}::uuid,
            ${env.empId}::uuid,
            ${env.usrId}::uuid,
            ${env.email},
            'SENT',
            ${env.requiresNotarization},
            false,
            ${env.renderedBody}
          )
          ON CONFLICT (esg_id) DO NOTHING
        `;
      }

      // Seed 1 strictly 6-key SPI-stripped IT provisioning ticket for Katrina Morales
      const seededItPayload = {
        legalName: "Katrina Morales",
        jobTitle: "Incoming Operations Specialist",
        orgUnitName: "Operations Division",
        managerName: "Rafael Mendoza",
        startDate: "2026-12-20",
        proposedEmail: "katrina.morales@cebuwave.example",
      };

      await tx`
        INSERT INTO public.it_provisioning_tickets (
          itp_id,
          itp_org_id,
          itp_emp_id,
          itp_ticket_ref,
          itp_status,
          itp_proposed_email,
          itp_requested_by_mem_id,
          itp_webhook_host,
          itp_payload_dto_json
        )
        VALUES (
          '88888888-8888-4888-8888-000000001301'::uuid,
          ${orgId}::uuid,
          ${katrinaEmpId}::uuid,
          'ITP-2026-0001',
          'SENT',
          'katrina.morales@cebuwave.example',
          ${memIdByKey.get("admin")}::uuid,
          'it-desk.cebuwave.example',
          ${JSON.stringify(seededItPayload)}::jsonb
        )
        ON CONFLICT (itp_org_id, itp_ticket_ref) DO NOTHING
      `;

      // 8. Leave & Time-Off Policies, Balances, Immutable Ledger & Seed Requests
      const leaveCycleYear = Number.parseInt(todayIso.slice(0, 4), 10);
      const todayDateUtc = new Date(`${todayIso}T00:00:00Z`);
      const daysUntilMonday = ((8 - todayDateUtc.getUTCDay()) % 7) || 7;
      const candidateMonday = addDaysIso(todayIso, daysUntilMonday);
      const candidateTuesday = addDaysIso(candidateMonday, 1);
      const pendingStartIso =
        candidateTuesday.slice(0, 4) === String(leaveCycleYear)
          ? candidateMonday
          : `${leaveCycleYear}-12-21`;
      const pendingEndIso =
        candidateTuesday.slice(0, 4) === String(leaveCycleYear)
          ? candidateTuesday
          : `${leaveCycleYear}-12-22`;

      const leavePolicySeeds = [
        {
          id: "88888888-8888-4888-8888-000000002001",
          code: "PH_SIL",
          name: "Service Incentive Leave (SIL)",
          category: "PH_SIL",
          isPaid: true,
          isStatutory: true,
          annualDays: "5.00",
          accrualMethod: "ANNUAL_GRANT",
          maxCarryOver: "0.00",
          convertible: true,
          minTenure: 12,
          reqAttachment: false,
          medicalSpi: false,
          allowHalfDay: true,
        },
        {
          id: "88888888-8888-4888-8888-000000002002",
          code: "VACATION",
          name: "Vacation Leave",
          category: "VACATION",
          isPaid: true,
          isStatutory: false,
          annualDays: "10.00",
          accrualMethod: "MONTHLY_ACCRUAL",
          maxCarryOver: "5.00",
          convertible: false,
          minTenure: 0,
          reqAttachment: false,
          medicalSpi: false,
          allowHalfDay: true,
        },
        {
          id: "88888888-8888-4888-8888-000000002003",
          code: "SICK",
          name: "Sick Leave",
          category: "SICK",
          isPaid: true,
          isStatutory: false,
          annualDays: "10.00",
          accrualMethod: "ANNUAL_GRANT",
          maxCarryOver: "0.00",
          convertible: false,
          minTenure: 0,
          reqAttachment: true,
          medicalSpi: true,
          allowHalfDay: true,
        },
        {
          id: "88888888-8888-4888-8888-000000002004",
          code: "PH_MATERNITY",
          name: "Expanded Maternity Leave",
          category: "PH_MATERNITY",
          isPaid: true,
          isStatutory: true,
          annualDays: "105.00",
          accrualMethod: "STATUTORY_EVENT",
          maxCarryOver: "0.00",
          convertible: false,
          minTenure: 0,
          reqAttachment: true,
          medicalSpi: true,
          allowHalfDay: false,
        },
        {
          id: "88888888-8888-4888-8888-000000002005",
          code: "PH_PATERNITY",
          name: "Paternity Leave",
          category: "PH_PATERNITY",
          isPaid: true,
          isStatutory: true,
          annualDays: "7.00",
          accrualMethod: "STATUTORY_EVENT",
          maxCarryOver: "0.00",
          convertible: false,
          minTenure: 0,
          reqAttachment: true,
          medicalSpi: false,
          allowHalfDay: false,
        },
        {
          id: "88888888-8888-4888-8888-000000002006",
          code: "PH_SOLO_PARENT",
          name: "Solo Parent Leave",
          category: "PH_SOLO_PARENT",
          isPaid: true,
          isStatutory: true,
          annualDays: "7.00",
          accrualMethod: "ANNUAL_GRANT",
          maxCarryOver: "0.00",
          convertible: false,
          minTenure: 6,
          reqAttachment: true,
          medicalSpi: false,
          allowHalfDay: false,
        },
        {
          id: "88888888-8888-4888-8888-000000002007",
          code: "UNPAID_LWOP",
          name: "Leave Without Pay (LWOP)",
          category: "UNPAID_LWOP",
          isPaid: false,
          isStatutory: false,
          annualDays: "0.00",
          accrualMethod: "STATUTORY_EVENT",
          maxCarryOver: "0.00",
          convertible: false,
          minTenure: 0,
          reqAttachment: false,
          medicalSpi: false,
          allowHalfDay: true,
        },
      ];

      const leavePolicyIdByCode = new Map();
      for (const pol of leavePolicySeeds) {
        const [lvpRow] = await tx`
          INSERT INTO public.leave_policies (
            lvp_id,
            lvp_org_id,
            lvp_code,
            lvp_name,
            lvp_category,
            lvp_jurisdiction,
            lvp_is_paid,
            lvp_is_statutory,
            lvp_annual_entitlement_days,
            lvp_accrual_method,
            lvp_max_carry_over_days,
            lvp_is_convertible_to_cash,
            lvp_min_tenure_months,
            lvp_requires_attachment,
            lvp_attachment_is_medical_spi,
            lvp_allow_half_day,
            lvp_is_active
          )
          VALUES (
            ${pol.id}::uuid,
            ${orgId}::uuid,
            ${pol.code},
            ${pol.name},
            ${pol.category},
            'PH',
            ${pol.isPaid},
            ${pol.isStatutory},
            ${pol.annualDays},
            ${pol.accrualMethod},
            ${pol.maxCarryOver},
            ${pol.convertible},
            ${pol.minTenure},
            ${pol.reqAttachment},
            ${pol.medicalSpi},
            ${pol.allowHalfDay},
            true
          )
          ON CONFLICT (lvp_org_id, lvp_code) DO UPDATE SET
            lvp_name = EXCLUDED.lvp_name,
            lvp_annual_entitlement_days = EXCLUDED.lvp_annual_entitlement_days,
            lvp_max_carry_over_days = EXCLUDED.lvp_max_carry_over_days,
            lvp_is_convertible_to_cash = EXCLUDED.lvp_is_convertible_to_cash,
            lvp_requires_attachment = EXCLUDED.lvp_requires_attachment,
            lvp_attachment_is_medical_spi = EXCLUDED.lvp_attachment_is_medical_spi,
            lvp_is_active = true,
            lvp_updated_at = now()
          RETURNING lvp_id
        `;
        leavePolicyIdByCode.set(pol.code, lvpRow.lvp_id);
      }

      // Seed Jeric's verified Medical SPI certificate document so his APPROVED Sick Leave
      // demonstrates RA 10173 medical SPI isolation against PEOPLE_MANAGER
      const jericMedCertDocId = "88888888-8888-4888-8888-000000001199";
      await tx`
        INSERT INTO public.employee_documents (
          doc_id,
          doc_org_id,
          doc_emp_id,
          doc_ou_id,
          doc_title,
          doc_category,
          doc_is_health_spi,
          doc_status,
          doc_av_scan_status,
          doc_retention_class,
          doc_retention_until,
          doc_file_name,
          doc_mime_type,
          doc_verified_by_mem_id,
          doc_verified_at
        )
        VALUES (
          ${jericMedCertDocId}::uuid,
          ${orgId}::uuid,
          ${jericEmpId}::uuid,
          ${opsOu.ou_id}::uuid,
          'Sick Leave Medical Certificate — Jeric Bautista',
          'HEALTH_PEME',
          true,
          'VERIFIED',
          'CLEAN',
          'LABOR_DOLE_3Y',
          '2029-12-31'::date,
          'jeric-sick-leave-medcert.pdf',
          'application/pdf',
          ${memIdByKey.get("admin")}::uuid,
          now()
        )
        ON CONFLICT (doc_id) DO NOTHING
      `;

      // Seed cycle-year leave_balances & idempotent non-PII ledger entries for active CebuWave staff
      const activeLeaveStaff = [
        { key: "owner", idx: 1, tenured: true },
        { key: "admin", idx: 2, tenured: true },
        { key: "hrbp", idx: 3, tenured: true },
        { key: "manager", idx: 4, tenured: true },
        { key: "employee", idx: 5, tenured: false },
        { key: "jeric", idx: 6, tenured: true },
        { key: "hannah", idx: 7, tenured: false },
      ];

      const balanceIdByKey = new Map();
      const adminUsrId = userIdByKey.get("admin");

      for (const staff of activeLeaveStaff) {
        const empId = empIdByKey.get(staff.key);
        const staffBalances = [
          {
            code: "PH_SIL",
            slot: 1,
            entitled: "5.00",
            accrued: staff.tenured ? "5.00" : "0.00",
            carried: "0.00",
            used: "0.00",
            pending: "0.00",
            entryType: "ANNUAL_GRANT",
          },
          {
            code: "VACATION",
            slot: 2,
            entitled: "10.00",
            accrued: staff.tenured ? "10.00" : "6.00",
            carried: staff.tenured ? "2.00" : "0.00",
            used: "0.00",
            pending:
              staff.key === "employee"
                ? "2.00"
                : staff.key === "hannah"
                  ? "1.00"
                  : "0.00",
            entryType: "MONTHLY_ACCRUAL",
          },
          {
            code: "SICK",
            slot: 3,
            entitled: "10.00",
            accrued: "10.00",
            carried: "0.00",
            used: staff.key === "jeric" ? "1.00" : "0.00",
            pending: "0.00",
            entryType: "ANNUAL_GRANT",
          },
          {
            code: "UNPAID_LWOP",
            slot: 4,
            entitled: "0.00",
            accrued: "0.00",
            carried: "0.00",
            used: "0.00",
            pending: "0.00",
            entryType: "ANNUAL_GRANT",
          },
        ];

        for (const item of staffBalances) {
          const lvpId = leavePolicyIdByCode.get(item.code);
          const suffix = String(staff.idx * 10 + item.slot).padStart(4, "0");
          const lvbSeedId = `88888888-8888-4888-8888-00000001${suffix}`;
          const lvlSeedId = `88888888-8888-4888-8888-00000002${suffix}`;

          await tx`
            INSERT INTO public.leave_balances (
              lvb_id,
              lvb_org_id,
              lvb_emp_id,
              lvb_lvp_id,
              lvb_cycle_year,
              lvb_entitled_days,
              lvb_accrued_days,
              lvb_carried_over_days,
              lvb_used_days,
              lvb_pending_days,
              lvb_monetized_days
            )
            VALUES (
              ${lvbSeedId}::uuid,
              ${orgId}::uuid,
              ${empId}::uuid,
              ${lvpId}::uuid,
              ${leaveCycleYear},
              ${item.entitled},
              ${item.accrued},
              ${item.carried},
              ${item.used},
              ${item.pending},
              '0.00'
            )
            ON CONFLICT (lvb_org_id, lvb_emp_id, lvb_lvp_id, lvb_cycle_year) DO NOTHING
          `;

          const [resolvedBal] = await tx`
            SELECT lvb_id FROM public.leave_balances
            WHERE lvb_org_id = ${orgId}::uuid
              AND lvb_emp_id = ${empId}::uuid
              AND lvb_lvp_id = ${lvpId}::uuid
              AND lvb_cycle_year = ${leaveCycleYear}
            LIMIT 1
          `;
          balanceIdByKey.set(`${staff.key}:${item.code}`, resolvedBal.lvb_id);

          if (Number(item.accrued) > 0) {
            await tx`
              INSERT INTO public.leave_ledger_entries (
                lvl_id,
                lvl_org_id,
                lvl_lvb_id,
                lvl_lvr_id,
                lvl_entry_type,
                lvl_delta_days,
                lvl_actor_usr_id,
                lvl_notes
              )
              VALUES (
                ${lvlSeedId}::uuid,
                ${orgId}::uuid,
                ${resolvedBal.lvb_id}::uuid,
                NULL,
                ${item.entryType},
                ${item.accrued},
                ${adminUsrId}::uuid,
                ${`${item.entryType}:${item.code}:${leaveCycleYear}`}
              )
              ON CONFLICT (lvl_id) DO NOTHING
            `;
          }
        }
      }

      // Seed 3 deterministic leave_requests + matching non-PII immutable ledger rows:
      // 1) Bea Navarro (Ops, reports to Rafael) — PENDING Vacation Leave (2.00d)
      const beaReqId = "88888888-8888-4888-8888-000000003001";
      await tx`
        INSERT INTO public.leave_requests (
          lvr_id,
          lvr_org_id,
          lvr_emp_id,
          lvr_lvp_id,
          lvr_cycle_year,
          lvr_start_date,
          lvr_end_date,
          lvr_is_half_day,
          lvr_half_day_slot,
          lvr_requested_days,
          lvr_is_paid_snapshot,
          lvr_reason,
          lvr_attachment_doc_id,
          lvr_status
        )
        VALUES (
          ${beaReqId}::uuid,
          ${orgId}::uuid,
          ${beaEmpId}::uuid,
          ${leavePolicyIdByCode.get("VACATION")}::uuid,
          ${leaveCycleYear},
          ${pendingStartIso}::date,
          ${pendingEndIso}::date,
          false,
          NULL,
          '2.00',
          true,
          'Planned family travel outside Cebu City with advance shift handover completed.',
          NULL,
          'PENDING'
        )
        ON CONFLICT (lvr_id) DO NOTHING
      `;
      await tx`
        INSERT INTO public.leave_ledger_entries (
          lvl_id,
          lvl_org_id,
          lvl_lvb_id,
          lvl_lvr_id,
          lvl_entry_type,
          lvl_delta_days,
          lvl_actor_usr_id,
          lvl_notes
        )
        VALUES (
          '88888888-8888-4888-8888-000000004001'::uuid,
          ${orgId}::uuid,
          ${balanceIdByKey.get("employee:VACATION")}::uuid,
          ${beaReqId}::uuid,
          'REQUEST_HOLD',
          '-2.00',
          ${beaUsrId}::uuid,
          ${`REQUEST_HOLD:VACATION:${pendingStartIso}..${pendingEndIso}`}
        )
        ON CONFLICT (lvl_id) DO NOTHING
      `;

      // 2) Jeric Bautista (Ops, reports to Rafael) — APPROVED Sick Leave today (Medical SPI wall + onApprovedLeave presence)
      const jericReqId = "88888888-8888-4888-8888-000000003002";
      await tx`
        INSERT INTO public.leave_requests (
          lvr_id,
          lvr_org_id,
          lvr_emp_id,
          lvr_lvp_id,
          lvr_cycle_year,
          lvr_start_date,
          lvr_end_date,
          lvr_is_half_day,
          lvr_half_day_slot,
          lvr_requested_days,
          lvr_is_paid_snapshot,
          lvr_reason,
          lvr_attachment_doc_id,
          lvr_status,
          lvr_reviewed_by_usr_id,
          lvr_reviewed_at,
          lvr_decision_notes
        )
        VALUES (
          ${jericReqId}::uuid,
          ${orgId}::uuid,
          ${jericEmpId}::uuid,
          ${leavePolicyIdByCode.get("SICK")}::uuid,
          ${leaveCycleYear},
          ${todayIso}::date,
          ${todayIso}::date,
          false,
          NULL,
          '1.00',
          true,
          'Approved medical rest day with HR-verified clinic certificate on file.',
          ${jericMedCertDocId}::uuid,
          'APPROVED',
          ${adminUsrId}::uuid,
          now(),
          'Verified with HR medical SPI isolation intact.'
        )
        ON CONFLICT (lvr_id) DO UPDATE SET
          lvr_start_date = EXCLUDED.lvr_start_date,
          lvr_end_date = EXCLUDED.lvr_end_date,
          lvr_attachment_doc_id = EXCLUDED.lvr_attachment_doc_id,
          lvr_updated_at = now()
      `;
      await tx`
        INSERT INTO public.leave_ledger_entries (
          lvl_id,
          lvl_org_id,
          lvl_lvb_id,
          lvl_lvr_id,
          lvl_entry_type,
          lvl_delta_days,
          lvl_actor_usr_id,
          lvl_notes
        )
        VALUES (
          '88888888-8888-4888-8888-000000004002'::uuid,
          ${orgId}::uuid,
          ${balanceIdByKey.get("jeric:SICK")}::uuid,
          ${jericReqId}::uuid,
          'REQUEST_DEDUCT',
          '-1.00',
          ${adminUsrId}::uuid,
          'REQUEST_DEDUCT:APPROVED:SICK'
        )
        ON CONFLICT (lvl_id) DO NOTHING
      `;

      // 3) Hannah Ocampo (Finance OU) — PENDING Vacation Leave (proves Scoped HRBP OU confinement)
      const hannahReqId = "88888888-8888-4888-8888-000000003003";
      await tx`
        INSERT INTO public.leave_requests (
          lvr_id,
          lvr_org_id,
          lvr_emp_id,
          lvr_lvp_id,
          lvr_cycle_year,
          lvr_start_date,
          lvr_end_date,
          lvr_is_half_day,
          lvr_half_day_slot,
          lvr_requested_days,
          lvr_is_paid_snapshot,
          lvr_reason,
          lvr_attachment_doc_id,
          lvr_status
        )
        VALUES (
          ${hannahReqId}::uuid,
          ${orgId}::uuid,
          ${hannahEmpId}::uuid,
          ${leavePolicyIdByCode.get("VACATION")}::uuid,
          ${leaveCycleYear},
          ${pendingStartIso}::date,
          ${pendingStartIso}::date,
          false,
          NULL,
          '1.00',
          true,
          'Personal errand day after Finance monthly reconciliation.',
          NULL,
          'PENDING'
        )
        ON CONFLICT (lvr_id) DO NOTHING
      `;
      await tx`
        INSERT INTO public.leave_ledger_entries (
          lvl_id,
          lvl_org_id,
          lvl_lvb_id,
          lvl_lvr_id,
          lvl_entry_type,
          lvl_delta_days,
          lvl_actor_usr_id,
          lvl_notes
        )
        VALUES (
          '88888888-8888-4888-8888-000000004003'::uuid,
          ${orgId}::uuid,
          ${balanceIdByKey.get("hannah:VACATION")}::uuid,
          ${hannahReqId}::uuid,
          'REQUEST_HOLD',
          '-1.00',
          ${adminUsrId}::uuid,
          ${`REQUEST_HOLD:VACATION:${pendingStartIso}..${pendingStartIso}`}
        )
        ON CONFLICT (lvl_id) DO NOTHING
      `;

      // =====================================================================
      // 11. Idempotent PH Statutory Payroll Seed (2026-03-B FINALIZED + 2026-04-A COMPUTED)
      // =====================================================================
      const seedMulDiv = (val, num, den) => {
        const v = BigInt(Math.trunc(val));
        const n = BigInt(Math.trunc(num));
        const d = BigInt(Math.trunc(den));
        return Number((v * n + d / 2n) / d);
      };
      const seedHalfSplit = (monthly, half) => {
        const first = Math.floor(monthly / 2);
        return half === "FIRST_HALF" ? first : monthly - first;
      };
      const seedFmtPhp = (centavos) => {
        const whole = Math.floor(Math.abs(centavos) / 100);
        const frac = String(Math.abs(centavos) % 100).padStart(2, "0");
        return `PHP ${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
      };
      const computeSeedPayrollRow = (monthlyBasic, deMinimisMonthly, taxableAllowMonthly, half, extraTaxable = 0) => {
        const totalMsc =
          monthlyBasic < 525_000
            ? 500_000
            : monthlyBasic >= 3_475_000
              ? 3_500_000
              : Math.min(3_500_000, 500_000 + (Math.floor((monthlyBasic - 525_000) / 50_000) + 1) * 50_000);
        const regMsc = Math.min(totalMsc, 2_000_000);
        const wispMsc = Math.max(0, totalMsc - 2_000_000);
        const sssEe = seedHalfSplit(seedMulDiv(regMsc, 5, 100), half);
        const sssEr = seedHalfSplit(seedMulDiv(regMsc, 10, 100), half);
        const wispEe = seedHalfSplit(seedMulDiv(wispMsc, 5, 100), half);
        const wispEr = seedHalfSplit(seedMulDiv(wispMsc, 10, 100), half);
        const ecEr = seedHalfSplit(totalMsc >= 1_500_000 ? 3_000 : 1_000, half);
        const phTotal = seedMulDiv(Math.min(10_000_000, Math.max(1_000_000, monthlyBasic)), 5, 100);
        const phEe = seedHalfSplit(Math.floor(phTotal / 2), half);
        const phEr = seedHalfSplit(phTotal - Math.floor(phTotal / 2), half);
        const hdmfMfs = Math.min(1_000_000, monthlyBasic);
        const hdmfEe = seedHalfSplit(Math.min(20_000, seedMulDiv(hdmfMfs, monthlyBasic <= 150_000 ? 1 : 2, 100)), half);
        const hdmfEr = seedHalfSplit(Math.min(20_000, seedMulDiv(hdmfMfs, 2, 100)), half);

        const periodBasic = seedHalfSplit(monthlyBasic, half);
        const deMinimis = seedHalfSplit(deMinimisMonthly, half);
        const taxableAllow = seedHalfSplit(taxableAllowMonthly, half);
        const totalStatEe = sssEe + wispEe + phEe + hdmfEe;
        const taxableIncome = Math.max(0, periodBasic + taxableAllow + extraTaxable - totalStatEe);
        let wtax = 0;
        if (taxableIncome > 1_041_700 && taxableIncome < 1_666_700) {
          wtax = seedMulDiv(taxableIncome - 1_041_700, 15, 100);
        } else if (taxableIncome >= 1_666_700 && taxableIncome < 3_333_300) {
          wtax = 93_750 + seedMulDiv(taxableIncome - 1_666_700, 20, 100);
        } else if (taxableIncome >= 3_333_300 && taxableIncome < 8_333_300) {
          wtax = 427_070 + seedMulDiv(taxableIncome - 3_333_300, 25, 100);
        } else if (taxableIncome >= 8_333_300 && taxableIncome < 33_333_300) {
          wtax = 1_677_070 + seedMulDiv(taxableIncome - 8_333_300, 30, 100);
        } else if (taxableIncome >= 33_333_300) {
          wtax = 9_177_070 + seedMulDiv(taxableIncome - 33_333_300, 35, 100);
        }
        const gross = periodBasic + deMinimis + taxableAllow + extraTaxable;
        const totalDed = totalStatEe + wtax;
        const net = Math.max(0, gross - totalDed);
        const thirteenth = seedMulDiv(periodBasic, 1, 12);
        return {
          periodBasic,
          deMinimis,
          taxableAllow,
          extraTaxable,
          gross,
          sssEe,
          sssEr,
          wispEe,
          wispEr,
          ecEr,
          phEe,
          phEr,
          hdmfEe,
          hdmfEr,
          taxableIncome,
          wtax,
          thirteenth,
          totalDed,
          net,
        };
      };

      const buildSeedPayslipPdfBuffer = (params) => {
        const pad = (label, value) => `${label.slice(0, 44).padEnd(44, " ")} ${value.padStart(20, " ")}`;
        const lines = [
          "LOOMBRACE PAYSLIP STATEMENT — IMMUTABLE ARCHIVAL COPY (TAX_BIR_5Y)",
          "======================================================================",
          `Organization      : CebuWave Operations Inc.`,
          `Payroll Period    : ${params.periodCode} — ${params.periodLabel}`,
          `Cutoff Window     : ${params.cutoffStart} to ${params.cutoffEnd} (SEMI_MONTHLY / ${params.half})`,
          `Pay Date          : ${params.payDate}`,
          `Employee          : ${params.empName} (${params.empCode})`,
          `Organization Unit : ${params.ouName}`,
          `Reference Doc ID  : ${params.docId}`,
          "----------------------------------------------------------------------",
          "EARNINGS & ADDITIONS",
          pad("Basic Pay (Period)", seedFmtPhp(params.row.periodBasic)),
          pad("De Minimis Benefits (Non-Taxable)", seedFmtPhp(params.row.deMinimis)),
          pad("Taxable Allowance", seedFmtPhp(params.row.taxableAllow)),
          "----------------------------------------------------------------------",
          pad("GROSS PAY", seedFmtPhp(params.row.gross)),
          "----------------------------------------------------------------------",
          "STATUTORY CONTRIBUTIONS, TAX & DEDUCTIONS",
          pad("SSS Regular (EE 5%)", seedFmtPhp(params.row.sssEe)),
          pad("SSS WISP / MPF (EE 5%)", seedFmtPhp(params.row.wispEe)),
          pad("PhilHealth (EE 2.5%)", seedFmtPhp(params.row.phEe)),
          pad("Pag-IBIG / HDMF (EE)", seedFmtPhp(params.row.hdmfEe)),
          pad("BIR TRAIN Withholding Tax", seedFmtPhp(params.row.wtax)),
          "----------------------------------------------------------------------",
          pad("TOTAL DEDUCTIONS", seedFmtPhp(params.row.totalDed)),
          "======================================================================",
          pad("NET PAY", seedFmtPhp(params.row.net)),
          "======================================================================",
          `13th-Month Accrual (PD 851, Period) : ${seedFmtPhp(params.row.thirteenth)}`,
          "Synthetic local/dev payroll record stored in private Cloudflare R2.",
          "Zero real personal data. Served via no-store authenticated preview.",
        ];
        const contentLines = ["BT", "/F1 10 Tf", "48 750 Td", "13 TL"];
        for (let i = 0; i < lines.length; i += 1) {
          const safe = escapePdfText(lines[i]);
          contentLines.push(i === 0 ? `(${safe}) Tj` : `T* (${safe}) Tj`);
        }
        contentLines.push("ET");
        const streamData = contentLines.join("\n");
        const objects = [
          "<< /Type /Catalog /Pages 2 0 R >>",
          "<< /Type /Pages /Kids [5 0 R] /Count 1 >>",
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
          `<< /Length ${Buffer.byteLength(streamData, "latin1")} >>\nstream\n${streamData}\nendstream`,
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>",
        ];
        const chunks = ["%PDF-1.4\n"];
        const offsets = [0];
        let byteOffset = Buffer.byteLength(chunks[0], "latin1");
        for (let i = 0; i < objects.length; i += 1) {
          offsets.push(byteOffset);
          const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
          chunks.push(entry);
          byteOffset += Buffer.byteLength(entry, "latin1");
        }
        const xrefStart = byteOffset;
        const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
        for (let i = 1; i <= objects.length; i += 1) {
          xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
        }
        const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
        return Buffer.from(chunks.join("") + xrefLines.join("") + trailer, "latin1");
      };

      const PAYROLL_COMP_SEEDS = [
        { key: "owner", cmpId: "88888888-8888-4888-8888-000000005001", priMarId: "88888888-8888-4888-8888-000000005301", priAprId: "88888888-8888-4888-8888-000000005501", docId: "88888888-8888-4888-8888-000000005201", empCode: "CW-001", empName: "Elena Reyes", ouPath: "/hq/finance/", ouName: "Finance & Executive", monthlyBasic: 12_000_000, deMinimis: 250_000, taxableAllow: 500_000, bankName: "BPI Corporate (Demo)", bankNumber: "0000-0000-1001", bankMasked: "****1001" },
        { key: "admin", cmpId: "88888888-8888-4888-8888-000000005002", priMarId: "88888888-8888-4888-8888-000000005302", priAprId: "88888888-8888-4888-8888-000000005502", docId: "88888888-8888-4888-8888-000000005202", empCode: "CW-002", empName: "Camille Soriano", ouPath: "/hq/", ouName: "Headquarters", monthlyBasic: 8_500_000, deMinimis: 200_000, taxableAllow: 300_000, bankName: "BPI Corporate (Demo)", bankNumber: "0000-0000-2002", bankMasked: "****2002" },
        { key: "hrbp", cmpId: "88888888-8888-4888-8888-000000005003", priMarId: "88888888-8888-4888-8888-000000005303", priAprId: "88888888-8888-4888-8888-000000005503", docId: "88888888-8888-4888-8888-000000005203", empCode: "CW-003", empName: "Marco Villanueva", ouPath: "/hq/operations/", ouName: "Operations Division", monthlyBasic: 5_200_000, deMinimis: 150_000, taxableAllow: 200_000, bankName: "UnionBank Demo", bankNumber: "0000-0000-3003", bankMasked: "****3003" },
        { key: "manager", cmpId: "88888888-8888-4888-8888-000000005004", priMarId: "88888888-8888-4888-8888-000000005304", priAprId: "88888888-8888-4888-8888-000000005504", docId: "88888888-8888-4888-8888-000000005204", empCode: "CW-004", empName: "Rafael Mendoza", ouPath: "/hq/operations/", ouName: "Operations Division", monthlyBasic: 6_500_000, deMinimis: 150_000, taxableAllow: 250_000, bankName: "UnionBank Demo", bankNumber: "0000-0000-4004", bankMasked: "****4004" },
        { key: "jeric", cmpId: "88888888-8888-4888-8888-000000005005", priMarId: "88888888-8888-4888-8888-000000005305", priAprId: "88888888-8888-4888-8888-000000005505", docId: "88888888-8888-4888-8888-000000005205", empCode: "CW-006", empName: "Jeric Bautista", ouPath: "/hq/operations/", ouName: "Operations Division", monthlyBasic: 2_800_000, deMinimis: 100_000, taxableAllow: 0, bankName: "BDO Demo", bankNumber: "0000-0000-6006", bankMasked: "****6006" },
        { key: "employee", cmpId: "88888888-8888-4888-8888-000000005006", priMarId: "88888888-8888-4888-8888-000000005306", priAprId: "88888888-8888-4888-8888-000000005506", docId: "88888888-8888-4888-8888-000000005206", empCode: "CW-007", empName: "Bea Navarro", ouPath: "/hq/operations/", ouName: "Operations Division", monthlyBasic: 2_600_000, deMinimis: 100_000, taxableAllow: 150_000, bankName: "BDO Demo", bankNumber: "0000-0000-4821", bankMasked: "****4821" },
        { key: "hannah", cmpId: "88888888-8888-4888-8888-000000005007", priMarId: "88888888-8888-4888-8888-000000005307", priAprId: "88888888-8888-4888-8888-000000005507", docId: "88888888-8888-4888-8888-000000005207", empCode: "CW-008", empName: "Hannah Ocampo", ouPath: "/hq/finance/", ouName: "Finance & Executive", monthlyBasic: 3_400_000, deMinimis: 100_000, taxableAllow: 100_000, bankName: "BPI Corporate (Demo)", bankNumber: "0000-0000-8008", bankMasked: "****8008" },
      ];

      const resolvedCmpIdByKey = new Map();
      const ownerUsrId = userIdByKey.get("owner");
      for (const seed of PAYROLL_COMP_SEEDS) {
        const empId = empIdByKey.get(seed.key);
        if (!empId) continue;
        const [existingCur] = await tx`
          SELECT cmp_id FROM public.employee_compensation
          WHERE cmp_org_id = ${orgId}::uuid AND cmp_emp_id = ${empId}::uuid AND cmp_is_current = true
          LIMIT 1
        `;
        if (existingCur) {
          resolvedCmpIdByKey.set(seed.key, existingCur.cmp_id);
        } else {
          await tx`
            INSERT INTO public.employee_compensation (
              cmp_id, cmp_org_id, cmp_emp_id, cmp_currency, cmp_pay_frequency,
              cmp_monthly_basic_centavos, cmp_de_minimis_monthly_centavos, cmp_taxable_allowance_monthly_centavos,
              cmp_work_days_per_year, cmp_is_mwe, cmp_sss_exempt, cmp_philhealth_exempt, cmp_pagibig_exempt,
              cmp_bank_name, cmp_bank_account_masked, cmp_bank_account_number,
              cmp_effective_from, cmp_effective_to, cmp_is_current, cmp_created_by_usr_id
            )
            VALUES (
              ${seed.cmpId}::uuid, ${orgId}::uuid, ${empId}::uuid, 'PHP', 'SEMI_MONTHLY',
              ${seed.monthlyBasic}, ${seed.deMinimis}, ${seed.taxableAllow},
              261, false, false, false, false,
              ${seed.bankName}, ${seed.bankMasked}, ${seed.bankNumber},
              '2026-01-01'::date, NULL, true, ${ownerUsrId}::uuid
            )
            ON CONFLICT (cmp_id) DO NOTHING
          `;
          resolvedCmpIdByKey.set(seed.key, seed.cmpId);
        }
      }

      // Compute deterministic totals for 2026-03-B (FINALIZED) and 2026-04-A (COMPUTED)
      let marGross = 0;
      let marDed = 0;
      let marNet = 0;
      let aprGross = 0;
      let aprDed = 0;
      let aprNet = 0;
      const marComputed = new Map();
      const aprComputed = new Map();

      for (const seed of PAYROLL_COMP_SEEDS) {
        const mRow = computeSeedPayrollRow(seed.monthlyBasic, seed.deMinimis, seed.taxableAllow, "SECOND_HALF", 0);
        marComputed.set(seed.key, mRow);
        marGross += mRow.gross;
        marDed += mRow.totalDed;
        marNet += mRow.net;

        const extraTax = seed.key === "employee" ? 150_000 : 0;
        const aRow = computeSeedPayrollRow(seed.monthlyBasic, seed.deMinimis, seed.taxableAllow, "FIRST_HALF", extraTax);
        aprComputed.set(seed.key, aRow);
        aprGross += aRow.gross;
        aprDed += aRow.totalDed;
        aprNet += aRow.net;
      }

      const prpMarSeedId = "88888888-8888-4888-8888-000000005101";
      const prpAprSeedId = "88888888-8888-4888-8888-000000005102";

      await tx`
        INSERT INTO public.payroll_periods (
          prp_id, prp_org_id, prp_code, prp_label, prp_jurisdiction, prp_pay_frequency,
          prp_statutory_half, prp_cutoff_start_date, prp_cutoff_end_date, prp_pay_date,
          prp_status, prp_employee_count, prp_total_gross_centavos, prp_total_deductions_centavos, prp_total_net_centavos,
          prp_computed_at, prp_approved_by_usr_id, prp_approved_at, prp_finalized_by_usr_id, prp_finalized_at, prp_created_by_usr_id
        )
        VALUES (
          ${prpMarSeedId}::uuid, ${orgId}::uuid, '2026-03-B', 'March 2026 — 2nd Half Cutoff', 'PH', 'SEMI_MONTHLY',
          'SECOND_HALF', '2026-03-16'::date, '2026-03-31'::date, '2026-04-05'::date,
          'FINALIZED', ${PAYROLL_COMP_SEEDS.length}, ${marGross}, ${marDed}, ${marNet},
          '2026-04-01T08:00:00.000Z'::timestamptz, ${ownerUsrId}::uuid, '2026-04-02T09:00:00.000Z'::timestamptz,
          ${ownerUsrId}::uuid, '2026-04-03T10:00:00.000Z'::timestamptz, ${ownerUsrId}::uuid
        )
        ON CONFLICT (prp_org_id, prp_code) DO NOTHING
      `;
      const [prpMarRow] = await tx`SELECT prp_id FROM public.payroll_periods WHERE prp_org_id = ${orgId}::uuid AND prp_code = '2026-03-B' LIMIT 1`;

      await tx`
        INSERT INTO public.payroll_periods (
          prp_id, prp_org_id, prp_code, prp_label, prp_jurisdiction, prp_pay_frequency,
          prp_statutory_half, prp_cutoff_start_date, prp_cutoff_end_date, prp_pay_date,
          prp_status, prp_employee_count, prp_total_gross_centavos, prp_total_deductions_centavos, prp_total_net_centavos,
          prp_computed_at, prp_created_by_usr_id
        )
        VALUES (
          ${prpAprSeedId}::uuid, ${orgId}::uuid, '2026-04-A', 'April 2026 — 1st Half Cutoff', 'PH', 'SEMI_MONTHLY',
          'FIRST_HALF', '2026-04-01'::date, '2026-04-15'::date, '2026-04-20'::date,
          'COMPUTED', ${PAYROLL_COMP_SEEDS.length}, ${aprGross}, ${aprDed}, ${aprNet},
          '2026-04-16T08:00:00.000Z'::timestamptz, ${ownerUsrId}::uuid
        )
        ON CONFLICT (prp_org_id, prp_code) DO NOTHING
      `;
      const [prpAprRow] = await tx`SELECT prp_id FROM public.payroll_periods WHERE prp_org_id = ${orgId}::uuid AND prp_code = '2026-04-A' LIMIT 1`;

      // Seed 1 sample adjustment on 2026-04-A for Bea Navarro
      if (prpAprRow && empIdByKey.get("employee")) {
        await tx`
          INSERT INTO public.payroll_adjustments (
            pra_id, pra_org_id, pra_prp_id, pra_emp_id, pra_kind, pra_label,
            pra_amount_centavos, pra_source_ref, pra_created_by_usr_id
          )
          VALUES (
            '88888888-8888-4888-8888-000000005401'::uuid, ${orgId}::uuid, ${prpAprRow.prp_id}::uuid,
            ${empIdByKey.get("employee")}::uuid, 'TAXABLE_EARNING', 'Weekend Queue Coverage Bonus',
            150000, 'OPS-ADJ-2026-04', ${ownerUsrId}::uuid
          )
          ON CONFLICT (pra_id) DO NOTHING
        `;
      }

      // Finalized 2026-03-B payslip PDFs (R2) + employee_documents + payroll_items (DO NOTHING for trigger safety!)
      for (const seed of PAYROLL_COMP_SEEDS) {
        const empId = empIdByKey.get(seed.key);
        const ouId = ouIdByPath.get(seed.ouPath);
        const cmpId = resolvedCmpIdByKey.get(seed.key);
        if (!empId || !ouId || !cmpId) continue;

        const mRow = marComputed.get(seed.key);
        const aRow = aprComputed.get(seed.key);
        const fileName = `payslip-2026-03-B-${seed.empCode}.pdf`;
        const storageKey = `tenants/${orgId}/employees/${empId}/docs/${seed.docId}/${fileName}`;
        const pdfBuffer = buildSeedPayslipPdfBuffer({
          periodCode: "2026-03-B",
          periodLabel: "March 2026 — 2nd Half Cutoff",
          cutoffStart: "2026-03-16",
          cutoffEnd: "2026-03-31",
          half: "SECOND_HALF",
          payDate: "2026-04-05",
          empCode: seed.empCode,
          empName: seed.empName,
          ouName: seed.ouName,
          docId: seed.docId,
          row: mRow,
        });
        const pdfSha256 = sha256BufferHex(pdfBuffer);

        cleanStorageSeedDocs.push({
          id: seed.docId,
          storageKey,
          buffer: pdfBuffer,
          mimeType: "application/pdf",
          byteLength: pdfBuffer.byteLength,
          sha256: pdfSha256,
        });

        await tx`
          INSERT INTO public.employee_documents (
            doc_id, doc_org_id, doc_emp_id, doc_ou_id, doc_tpl_id,
            doc_title, doc_category, doc_is_health_spi, doc_status, doc_av_scan_status,
            doc_retention_class, doc_retention_until, doc_storage_object_key,
            doc_file_name, doc_mime_type, doc_file_bytes, doc_sha256_hash,
            doc_submitted_at, doc_verified_by_mem_id, doc_verified_at
          )
          VALUES (
            ${seed.docId}::uuid, ${orgId}::uuid, ${empId}::uuid, ${ouId}::uuid, NULL,
            ${`Payslip — 2026-03-B (${seed.empCode})`}, 'PAYSLIP', false, 'VERIFIED', 'CLEAN',
            'TAX_BIR_5Y', '2031-12-31'::date, ${storageKey},
            ${fileName}, 'application/pdf', ${pdfBuffer.byteLength}, ${pdfSha256},
            '2026-04-03T10:00:00.000Z'::timestamptz, ${ownerMemId}::uuid, '2026-04-03T10:00:00.000Z'::timestamptz
          )
          ON CONFLICT (doc_id) DO NOTHING
        `;

        // CRITICAL: ON CONFLICT DO NOTHING so re-running pnpm db:seed-dev never fires trg_payroll_items_finalized_immutable!
        if (prpMarRow) {
          await tx`
            INSERT INTO public.payroll_items (
              pri_id, pri_org_id, pri_prp_id, pri_emp_id, pri_ou_id, pri_cmp_id, pri_currency,
              pri_monthly_basic_snapshot_centavos, pri_period_basic_centavos,
              pri_paid_leave_days_x100, pri_unpaid_lwop_days_x100, pri_lwop_deduction_centavos,
              pri_late_mins, pri_late_deduction_centavos, pri_nsd_mins, pri_nsd_pay_centavos,
              pri_de_minimis_centavos, pri_taxable_allowance_centavos,
              pri_adjustments_taxable_centavos, pri_adjustments_nontaxable_centavos, pri_adjustments_deduction_centavos,
              pri_gross_pay_centavos, pri_sss_ee_centavos, pri_sss_er_centavos,
              pri_sss_wisp_ee_centavos, pri_sss_wisp_er_centavos, pri_sss_ec_er_centavos,
              pri_philhealth_ee_centavos, pri_philhealth_er_centavos,
              pri_pagibig_ee_centavos, pri_pagibig_er_centavos,
              pri_taxable_income_centavos, pri_withholding_tax_centavos,
              pri_thirteenth_month_accrual_centavos, pri_total_deductions_centavos, pri_net_pay_centavos,
              pri_payslip_doc_id, pri_payslip_sha256, pri_is_finalized
            )
            VALUES (
              ${seed.priMarId}::uuid, ${orgId}::uuid, ${prpMarRow.prp_id}::uuid, ${empId}::uuid, ${ouId}::uuid, ${cmpId}::uuid, 'PHP',
              ${seed.monthlyBasic}, ${mRow.periodBasic},
              0, 0, 0,
              0, 0, 0, 0,
              ${mRow.deMinimis}, ${mRow.taxableAllow},
              0, 0, 0,
              ${mRow.gross}, ${mRow.sssEe}, ${mRow.sssEr},
              ${mRow.wispEe}, ${mRow.wispEr}, ${mRow.ecEr},
              ${mRow.phEe}, ${mRow.phEr},
              ${mRow.hdmfEe}, ${mRow.hdmfEr},
              ${mRow.taxableIncome}, ${mRow.wtax},
              ${mRow.thirteenth}, ${mRow.totalDed}, ${mRow.net},
              ${seed.docId}::uuid, ${pdfSha256}, true
            )
            ON CONFLICT (pri_org_id, pri_prp_id, pri_emp_id) DO NOTHING
          `;
        }

        if (prpAprRow) {
          await tx`
            INSERT INTO public.payroll_items (
              pri_id, pri_org_id, pri_prp_id, pri_emp_id, pri_ou_id, pri_cmp_id, pri_currency,
              pri_monthly_basic_snapshot_centavos, pri_period_basic_centavos,
              pri_paid_leave_days_x100, pri_unpaid_lwop_days_x100, pri_lwop_deduction_centavos,
              pri_late_mins, pri_late_deduction_centavos, pri_nsd_mins, pri_nsd_pay_centavos,
              pri_de_minimis_centavos, pri_taxable_allowance_centavos,
              pri_adjustments_taxable_centavos, pri_adjustments_nontaxable_centavos, pri_adjustments_deduction_centavos,
              pri_gross_pay_centavos, pri_sss_ee_centavos, pri_sss_er_centavos,
              pri_sss_wisp_ee_centavos, pri_sss_wisp_er_centavos, pri_sss_ec_er_centavos,
              pri_philhealth_ee_centavos, pri_philhealth_er_centavos,
              pri_pagibig_ee_centavos, pri_pagibig_er_centavos,
              pri_taxable_income_centavos, pri_withholding_tax_centavos,
              pri_thirteenth_month_accrual_centavos, pri_total_deductions_centavos, pri_net_pay_centavos,
              pri_payslip_doc_id, pri_payslip_sha256, pri_is_finalized
            )
            VALUES (
              ${seed.priAprId}::uuid, ${orgId}::uuid, ${prpAprRow.prp_id}::uuid, ${empId}::uuid, ${ouId}::uuid, ${cmpId}::uuid, 'PHP',
              ${seed.monthlyBasic}, ${aRow.periodBasic},
              0, 0, 0,
              0, 0, 0, 0,
              ${aRow.deMinimis}, ${aRow.taxableAllow},
              ${aRow.extraTaxable}, 0, 0,
              ${aRow.gross}, ${aRow.sssEe}, ${aRow.sssEr},
              ${aRow.wispEe}, ${aRow.wispEr}, ${aRow.ecEr},
              ${aRow.phEe}, ${aRow.phEr},
              ${aRow.hdmfEe}, ${aRow.hdmfEr},
              ${aRow.taxableIncome}, ${aRow.wtax},
              ${aRow.thirteenth}, ${aRow.totalDed}, ${aRow.net},
              NULL, NULL, false
            )
            ON CONFLICT (pri_org_id, pri_prp_id, pri_emp_id) DO NOTHING
          `;
        }
      }

      // =========================================================================
      // Annual Performance & OKR Cycles, Weighted Goals & RA 8792 Review PDF Seed
      // Uses ON CONFLICT DO NOTHING on locked reviews so re-runs stay idempotent.
      // =========================================================================
      const buildSeedPerfPdfBuffer = (params) => {
        const bodyLines = [
          "LOOMBRACE PERFORMANCE REVIEW RECORD - ARCHIVAL COPY (CIVIL_CONTRACT_4Y)",
          "================================================================================",
          `Organization        : CebuWave Operations Inc.`,
          `Cycle               : ${params.cycleCode} - ${params.cycleTitle} (ANNUAL)`,
          `Period Window       : 2025-01-01 to 2025-12-31`,
          `Rating Scale        : 1.00 to 5.00`,
          `Employee            : ${params.empName} (${params.empCode})`,
          `Organization Unit   : ${params.ouName}`,
          `Reviewing Manager   : Rafael Mendoza`,
          `Review Record ID    : ${params.reviewId}`,
          `Vault Document ID   : ${params.docId}`,
          "--------------------------------------------------------------------------------",
          "WEIGHTED OKRS, KPIS & COMPETENCIES",
          "1. [OKR] Maintain Queue SLA Attainment Above 97% (Weight: 60%, Progress: 100%)",
          "   Self Score: 4.50 / 5.00 | Manager Score: 4.40 / 5.00",
          "2. [KPI] Zero Unresolved Compliance Audit Exceptions (Weight: 40%, Progress: 100%)",
          "   Self Score: 4.25 / 5.00 | Manager Score: 4.25 / 5.00",
          "--------------------------------------------------------------------------------",
          "Self Weighted Score     : 4.40 / 5.00",
          "Manager Weighted Score  : 4.34 / 5.00 (MEETS_EXPECTATIONS)",
          "Locked Calibrated Score : 4.35 / 5.00 (MEETS_EXPECTATIONS)",
          "Calibration Notes       : Consistent SLA reliability and clean compliance logs.",
        ];
        const certLines = [
          "CERTIFICATE OF ELECTRONIC ACKNOWLEDGMENT - REPUBLIC ACT NO. 8792",
          "================================================================================",
          `Organization            : CebuWave Operations Inc.`,
          `Performance Cycle       : ${params.cycleCode} - ${params.cycleTitle}`,
          `Review Record ID        : ${params.reviewId}`,
          `Vault Document ID       : ${params.docId}`,
          `Signer Account Email    : ${params.signerEmail}`,
          `Typed Legal Name        : ${params.empName}`,
          `Explicit Consent        : AFFIRMATIVELY RECORDED (NPC Advisory 2025-02 / RA 10173)`,
          `Acknowledged At (UTC)   : 2026-01-19T06:30:00.000Z`,
          `Trusted Client IP       : 198.51.100.40`,
          `Statutory Retention     : CIVIL_CONTRACT_4Y (Civil Code Art. 1146 / RA 8792)`,
          "Synthetic local/dev archived record stored in private Cloudflare R2.",
        ];
        const pages = [bodyLines, certLines];
        const objects = [
          "<< /Type /Catalog /Pages 2 0 R >>",
          "",
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ];
        const pageNums = [];
        for (const lines of pages) {
          const contentLines = ["BT", "/F1 10 Tf", "48 750 Td", "13 TL"];
          for (let i = 0; i < lines.length; i += 1) {
            const safe = escapePdfText(lines[i]);
            contentLines.push(i === 0 ? `(${safe}) Tj` : `T* (${safe}) Tj`);
          }
          contentLines.push("ET");
          const streamData = contentLines.join("\n");
          const contentObj = objects.length + 1;
          objects.push(`<< /Length ${Buffer.byteLength(streamData, "latin1")} >>\nstream\n${streamData}\nendstream`);
          const pageObj = objects.length + 1;
          pageNums.push(pageObj);
          objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObj} 0 R >>`);
        }
        objects[1] = `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageNums.length} >>`;
        const chunks = ["%PDF-1.4\n"];
        const offsets = [0];
        let byteOffset = Buffer.byteLength(chunks[0], "latin1");
        for (let i = 0; i < objects.length; i += 1) {
          offsets.push(byteOffset);
          const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
          chunks.push(entry);
          byteOffset += Buffer.byteLength(entry, "latin1");
        }
        const xrefStart = byteOffset;
        const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
        for (let i = 1; i <= objects.length; i += 1) {
          xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
        }
        const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
        return Buffer.from(chunks.join("") + xrefLines.join("") + trailer, "latin1");
      };

      const pcy2025Id = "88888888-8888-4888-8888-000000006001";
      const pcy2026Id = "88888888-8888-4888-8888-000000006002";

      await tx`
        INSERT INTO public.performance_cycles (
          pcy_id, pcy_org_id, pcy_code, pcy_title, pcy_kind,
          pcy_period_start_date, pcy_period_end_date,
          pcy_self_review_due_date, pcy_manager_review_due_date, pcy_calibration_due_date,
          pcy_status, pcy_rating_scale_max, pcy_require_weight_sum_100,
          pcy_created_by_usr_id, pcy_closed_by_usr_id, pcy_closed_at
        )
        VALUES (
          ${pcy2025Id}::uuid, ${orgId}::uuid, '2025-ANNUAL', '2025 Annual Performance & OKR Review', 'ANNUAL',
          '2025-01-01'::date, '2025-12-31'::date,
          '2026-01-05'::date, '2026-01-10'::date, '2026-01-15'::date,
          'CLOSED', 5, true,
          ${ownerUsrId}::uuid, ${ownerUsrId}::uuid, '2026-01-20T09:00:00.000Z'::timestamptz
        )
        ON CONFLICT (pcy_org_id, pcy_code) DO NOTHING
      `;
      const [pcy2025Row] = await tx`SELECT pcy_id FROM public.performance_cycles WHERE pcy_org_id = ${orgId}::uuid AND pcy_code = '2025-ANNUAL' LIMIT 1`;

      await tx`
        INSERT INTO public.performance_cycles (
          pcy_id, pcy_org_id, pcy_code, pcy_title, pcy_kind,
          pcy_period_start_date, pcy_period_end_date,
          pcy_self_review_due_date, pcy_manager_review_due_date, pcy_calibration_due_date,
          pcy_status, pcy_rating_scale_max, pcy_require_weight_sum_100,
          pcy_created_by_usr_id
        )
        VALUES (
          ${pcy2026Id}::uuid, ${orgId}::uuid, '2026-H1', '2026 H1 Mid-Year OKR & Calibration Cycle', 'SEMI_ANNUAL',
          '2026-01-01'::date, '2026-06-30'::date,
          '2026-06-10'::date, '2026-06-18'::date, '2026-06-28'::date,
          'CALIBRATION', 5, true,
          ${ownerUsrId}::uuid
        )
        ON CONFLICT (pcy_org_id, pcy_code) DO NOTHING
      `;
      const [pcy2026Row] = await tx`SELECT pcy_id FROM public.performance_cycles WHERE pcy_org_id = ${orgId}::uuid AND pcy_code = '2026-H1' LIMIT 1`;

      const perfOpsOuId = ouIdByPath.get("/hq/operations/");
      const perfFinOuId = ouIdByPath.get("/hq/finance/");
      const perfBeaEmpId = empIdByKey.get("employee");
      const perfJericEmpId = empIdByKey.get("jeric");
      const perfHannahEmpId = empIdByKey.get("hannah");
      const perfRafaelEmpId = empIdByKey.get("manager");
      const perfMarcoEmpId = empIdByKey.get("hrbp");
      const perfElenaEmpId = empIdByKey.get("owner");
      const perfCamilleEmpId = empIdByKey.get("admin");
      const perfManagerUsrId = userIdByKey.get("manager");

      if (pcy2025Row && perfBeaEmpId && perfOpsOuId) {
        const prv2025BeaId = "88888888-8888-4888-8888-000000006201";
        const doc2025BeaId = "88888888-8888-4888-8888-000000006301";
        const fileName = "performance-review-2025-ANNUAL-CW-007.pdf";
        const storageKey = `tenants/${orgId}/employees/${perfBeaEmpId}/docs/${doc2025BeaId}/${fileName}`;
        const pdfBuffer = buildSeedPerfPdfBuffer({
          cycleCode: "2025-ANNUAL",
          cycleTitle: "2025 Annual Performance & OKR Review",
          empName: "Bea Navarro",
          empCode: "CW-007",
          ouName: "Operations Division",
          reviewId: prv2025BeaId,
          docId: doc2025BeaId,
          signerEmail: "bea.navarro@cebuwave.example",
        });
        const pdfSha256 = sha256BufferHex(pdfBuffer);

        cleanStorageSeedDocs.push({
          id: doc2025BeaId,
          storageKey,
          buffer: pdfBuffer,
          mimeType: "application/pdf",
          byteLength: pdfBuffer.byteLength,
          sha256: pdfSha256,
        });

        await tx`
          INSERT INTO public.employee_documents (
            doc_id, doc_org_id, doc_emp_id, doc_ou_id, doc_tpl_id,
            doc_title, doc_category, doc_is_health_spi, doc_status, doc_av_scan_status,
            doc_retention_class, doc_retention_until, doc_storage_object_key,
            doc_file_name, doc_mime_type, doc_file_bytes, doc_sha256_hash,
            doc_submitted_at, doc_verified_by_mem_id, doc_verified_at
          )
          VALUES (
            ${doc2025BeaId}::uuid, ${orgId}::uuid, ${perfBeaEmpId}::uuid, ${perfOpsOuId}::uuid, NULL,
            'Performance Review — 2025-ANNUAL (CW-007)', 'PERFORMANCE_REVIEW', false, 'VERIFIED', 'CLEAN',
            'CIVIL_CONTRACT_4Y', '2030-01-19'::date, ${storageKey},
            ${fileName}, 'application/pdf', ${pdfBuffer.byteLength}, ${pdfSha256},
            '2026-01-19T06:30:00.000Z'::timestamptz, ${ownerMemId}::uuid, '2026-01-19T06:30:00.000Z'::timestamptz
          )
          ON CONFLICT (doc_id) DO NOTHING
        `;

        await tx`
          INSERT INTO public.performance_goals (
            pgl_id, pgl_org_id, pgl_pcy_id, pgl_emp_id, pgl_ou_id, pgl_kind,
            pgl_title, pgl_description, pgl_key_results_json,
            pgl_weight_pct, pgl_progress_pct, pgl_self_score_x100, pgl_manager_score_x100,
            pgl_status, pgl_created_by_usr_id
          )
          VALUES
            (
              '88888888-8888-4888-8888-000000006101'::uuid, ${orgId}::uuid, ${pcy2025Row.pcy_id}::uuid, ${perfBeaEmpId}::uuid, ${perfOpsOuId}::uuid, 'OKR',
              'Maintain Queue SLA Attainment Above 97%', 'Deliver consistent shift coverage and ticket accuracy across peak queues.',
              ${JSON.stringify([{ id: "kr-2025-1", metric: "Weekly SLA attainment", target: ">= 97%", progressPct: 100 }])}::jsonb,
              60, 100, 450, 440, 'COMPLETED', ${perfManagerUsrId}::uuid
            ),
            (
              '88888888-8888-4888-8888-000000006102'::uuid, ${orgId}::uuid, ${pcy2025Row.pcy_id}::uuid, ${perfBeaEmpId}::uuid, ${perfOpsOuId}::uuid, 'KPI',
              'Zero Unresolved Compliance Audit Exceptions', 'Keep daily shift logs and 201 submissions clean and timely.',
              ${JSON.stringify([{ id: "kr-2025-2", metric: "Open DTR exceptions", target: "0 overdue", progressPct: 100 }])}::jsonb,
              40, 100, 425, 425, 'COMPLETED', ${perfManagerUsrId}::uuid
            )
          ON CONFLICT (pgl_id) DO NOTHING
        `;

        // CRITICAL: ON CONFLICT DO NOTHING so re-running never hits trg_performance_reviews_locked_immutable
        await tx`
          INSERT INTO public.performance_reviews (
            prv_id, prv_org_id, prv_pcy_id, prv_emp_id, prv_ou_id, prv_manager_emp_id,
            prv_status, prv_self_summary, prv_self_weighted_score_x100, prv_self_submitted_at,
            prv_manager_summary, prv_manager_strengths, prv_manager_growth_areas,
            prv_manager_weighted_score_x100, prv_manager_rating_band, prv_manager_submitted_by_usr_id, prv_manager_submitted_at,
            prv_calibrated_score_x100, prv_calibrated_rating_band, prv_calibration_notes,
            prv_calibrated_by_usr_id, prv_calibrated_at, prv_is_calibration_locked,
            prv_ack_consent_checked, prv_ack_typed_name, prv_ack_employee_comment,
            prv_ack_ip, prv_ack_user_agent, prv_acknowledged_at,
            prv_archived_doc_id, prv_archived_pdf_sha256
          )
          VALUES (
            ${prv2025BeaId}::uuid, ${orgId}::uuid, ${pcy2025Row.pcy_id}::uuid, ${perfBeaEmpId}::uuid, ${perfOpsOuId}::uuid, ${perfRafaelEmpId}::uuid,
            'ACKNOWLEDGED',
            'Met every SLA target across night-shift operations and closed all compliance tasks on schedule.', 440, '2026-01-04T08:00:00.000Z'::timestamptz,
            'Reliable teammate who consistently exceeded ticket response targets with zero compliance findings.',
            'Strong shift discipline and escalation judgment.', 'Lead peer onboarding shadowing in 2026.',
            434, 'MEETS_EXPECTATIONS', ${perfManagerUsrId}::uuid, '2026-01-09T09:00:00.000Z'::timestamptz,
            435, 'MEETS_EXPECTATIONS', 'Aligned with Operations Division benchmark cohort.',
            ${ownerUsrId}::uuid, '2026-01-14T10:00:00.000Z'::timestamptz, true,
            true, 'Bea Navarro', 'Acknowledged and grateful for the 2026 shadowing goal.',
            '198.51.100.40', 'Loombrace Web Client (Seed)', '2026-01-19T06:30:00.000Z'::timestamptz,
            ${doc2025BeaId}::uuid, ${pdfSha256}
          )
          ON CONFLICT (prv_org_id, prv_pcy_id, prv_emp_id) DO NOTHING
        `;
      }

      if (pcy2026Row && perfOpsOuId && perfFinOuId) {
        const seed2026Goals = [
          // Bea Navarro (Ops, 100% weight -> CALIBRATED ready for RA 8792 ack)
          { id: "88888888-8888-4888-8888-000000006111", empId: perfBeaEmpId, ouId: perfOpsOuId, kind: "OKR", title: "Reduce First-Response Escalation Latency", desc: "Shorten night-shift escalation triage below 12 minutes.", kr: [{ id: "kr-b1", metric: "Median triage time", target: "< 12 min", progressPct: 92 }], weight: 60, progress: 92, selfScore: 450, mgrScore: 460, status: "LOCKED" },
          { id: "88888888-8888-4888-8888-000000006112", empId: perfBeaEmpId, ouId: perfOpsOuId, kind: "COMPETENCY", title: "Mentor Two Newly Promoted Support Associates", desc: "Run structured weekly shadowing check-ins.", kr: [{ id: "kr-b2", metric: "Associates ramped", target: "2 staff", progressPct: 100 }], weight: 40, progress: 100, selfScore: 440, mgrScore: 450, status: "LOCKED" },
          // Jeric Bautista (Ops, 100% weight -> MANAGER_SUBMITTED ready for HR calibration)
          { id: "88888888-8888-4888-8888-000000006113", empId: perfJericEmpId, ouId: perfOpsOuId, kind: "OKR", title: "Maintain 98.5% Schedule Adherence", desc: "Sustained shift compliance on rotating operations coverage.", kr: [{ id: "kr-j1", metric: "Adherence ratio", target: ">= 98.5%", progressPct: 88 }], weight: 50, progress: 88, selfScore: 410, mgrScore: 400, status: "ACTIVE" },
          { id: "88888888-8888-4888-8888-000000006114", empId: perfJericEmpId, ouId: perfOpsOuId, kind: "KPI", title: "Resolve Customer Follow-Ups Within 24 Hours", desc: "Zero aged unresolved tickets beyond SLA window.", kr: [{ id: "kr-j2", metric: "24h resolution", target: ">= 96%", progressPct: 90 }], weight: 50, progress: 90, selfScore: 420, mgrScore: 410, status: "ACTIVE" },
          // Hannah Ocampo (Finance, 100% weight -> MANAGER_SUBMITTED for Finance OU isolation test)
          { id: "88888888-8888-4888-8888-000000006115", empId: perfHannahEmpId, ouId: perfFinOuId, kind: "OKR", title: "Close Monthly BIR & Statutory Reconciliations Early", desc: "Complete SSS/PhilHealth/Pag-IBIG/BIR reconciliations 2 days before deadline.", kr: [{ id: "kr-h1", metric: "On-time monthly closes", target: "6 / 6 months", progressPct: 100 }], weight: 70, progress: 100, selfScore: 470, mgrScore: 465, status: "ACTIVE" },
          { id: "88888888-8888-4888-8888-000000006116", empId: perfHannahEmpId, ouId: perfFinOuId, kind: "KPI", title: "Zero Payroll Variance Corrections Post-Finalize", desc: "Validate statutory tables before approval lock.", kr: [{ id: "kr-h2", metric: "Post-close adjustments", target: "0", progressPct: 100 }], weight: 30, progress: 100, selfScore: 450, mgrScore: 450, status: "ACTIVE" },
          // Rafael Mendoza (Ops, 100% weight -> SELF_SUBMITTED)
          { id: "88888888-8888-4888-8888-000000006117", empId: perfRafaelEmpId, ouId: perfOpsOuId, kind: "OKR", title: "Keep Team Overbreak Rate Below 2%", desc: "Proactive shift planning and break handoffs across direct reports.", kr: [{ id: "kr-r1", metric: "Team overbreak rate", target: "< 2%", progressPct: 85 }], weight: 60, progress: 85, selfScore: 430, mgrScore: null, status: "ACTIVE" },
          { id: "88888888-8888-4888-8888-000000006118", empId: perfRafaelEmpId, ouId: perfOpsOuId, kind: "COMPETENCY", title: "Complete All Day-150 Probation Evaluations On Time", desc: "Submit objective coaching notes ahead of statutory deadlines.", kr: [{ id: "kr-r2", metric: "On-time evaluations", target: "100%", progressPct: 100 }], weight: 40, progress: 100, selfScore: 440, mgrScore: null, status: "ACTIVE" },
          // Marco Villanueva (Ops, 100% weight -> NOT_STARTED, anti-self-approval calibration check)
          { id: "88888888-8888-4888-8888-000000006119", empId: perfMarcoEmpId, ouId: perfOpsOuId, kind: "OKR", title: "Keep Ops 201 Vault Verification Turnaround Under 48h", desc: "Ensure clean pre-boarding document clearance inside Operations.", kr: [{ id: "kr-m1", metric: "Median SLA turnaround", target: "< 48h", progressPct: 75 }], weight: 100, progress: 75, selfScore: null, mgrScore: null, status: "ACTIVE" },
        ];

        for (const g of seed2026Goals) {
          if (!g.empId) continue;
          await tx`
            INSERT INTO public.performance_goals (
              pgl_id, pgl_org_id, pgl_pcy_id, pgl_emp_id, pgl_ou_id, pgl_kind,
              pgl_title, pgl_description, pgl_key_results_json,
              pgl_weight_pct, pgl_progress_pct, pgl_self_score_x100, pgl_manager_score_x100,
              pgl_status, pgl_created_by_usr_id
            )
            VALUES (
              ${g.id}::uuid, ${orgId}::uuid, ${pcy2026Row.pcy_id}::uuid, ${g.empId}::uuid, ${g.ouId}::uuid, ${g.kind},
              ${g.title}, ${g.desc}, ${JSON.stringify(g.kr)}::jsonb,
              ${g.weight}, ${g.progress}, ${g.selfScore}, ${g.mgrScore},
              ${g.status}, ${ownerUsrId}::uuid
            )
            ON CONFLICT (pgl_id) DO NOTHING
          `;
        }

        const seed2026Reviews = [
          { id: "88888888-8888-4888-8888-000000006211", empId: perfBeaEmpId, ouId: perfOpsOuId, mgrEmpId: perfRafaelEmpId, status: "CALIBRATED", selfSummary: "Delivered faster night-shift escalation triage and mentored two associates.", selfScore: 446, mgrSummary: "Strong leadership progression across peer mentoring and escalation speed.", mgrStrengths: "Clear escalation ownership and calm shift handoffs.", mgrGrowth: "Document runbooks for future cross-team handoffs.", mgrScore: 456, mgrBand: "EXCEEDS_EXPECTATIONS", calScore: 455, calBand: "EXCEEDS_EXPECTATIONS", calNotes: "Confirmed exceeds cohort benchmark for H1 2026.", locked: true },
          { id: "88888888-8888-4888-8888-000000006212", empId: perfJericEmpId, ouId: perfOpsOuId, mgrEmpId: perfRafaelEmpId, status: "MANAGER_SUBMITTED", selfSummary: "Kept schedule adherence and customer follow-ups above target.", selfScore: 415, mgrSummary: "Consistent delivery and reliable ticket hygiene.", mgrStrengths: "High accuracy on customer follow-up records.", mgrGrowth: "Build confidence handling peak-hour escalations.", mgrScore: 405, mgrBand: "MEETS_EXPECTATIONS", calScore: null, calBand: null, calNotes: null, locked: false },
          { id: "88888888-8888-4888-8888-000000006213", empId: perfHannahEmpId, ouId: perfFinOuId, mgrEmpId: perfElenaEmpId, status: "MANAGER_SUBMITTED", selfSummary: "Closed all statutory reconciliations early with zero rework.", selfScore: 464, mgrSummary: "Flawless statutory accuracy and early filing cadence.", mgrStrengths: "Deep mastery of PH statutory reporting.", mgrGrowth: "Cross-train backup reviewer for peak year-end filings.", mgrScore: 461, mgrBand: "EXCEEDS_EXPECTATIONS", calScore: null, calBand: null, calNotes: null, locked: false },
          { id: "88888888-8888-4888-8888-000000006214", empId: perfRafaelEmpId, ouId: perfOpsOuId, mgrEmpId: perfElenaEmpId, status: "SELF_SUBMITTED", selfSummary: "Kept team overbreak low and delivered all probation evaluations ahead of deadlines.", selfScore: 434, mgrSummary: null, mgrStrengths: null, mgrGrowth: null, mgrScore: null, mgrBand: null, calScore: null, calBand: null, calNotes: null, locked: false },
          { id: "88888888-8888-4888-8888-000000006215", empId: perfMarcoEmpId, ouId: perfOpsOuId, mgrEmpId: perfCamilleEmpId, status: "NOT_STARTED", selfSummary: null, selfScore: null, mgrSummary: null, mgrStrengths: null, mgrGrowth: null, mgrScore: null, mgrBand: null, calScore: null, calBand: null, calNotes: null, locked: false },
        ];

        for (const r of seed2026Reviews) {
          if (!r.empId) continue;
          await tx`
            INSERT INTO public.performance_reviews (
              prv_id, prv_org_id, prv_pcy_id, prv_emp_id, prv_ou_id, prv_manager_emp_id,
              prv_status, prv_self_summary, prv_self_weighted_score_x100, prv_self_submitted_at,
              prv_manager_summary, prv_manager_strengths, prv_manager_growth_areas,
              prv_manager_weighted_score_x100, prv_manager_rating_band, prv_manager_submitted_by_usr_id, prv_manager_submitted_at,
              prv_calibrated_score_x100, prv_calibrated_rating_band, prv_calibration_notes,
              prv_calibrated_by_usr_id, prv_calibrated_at, prv_is_calibration_locked
            )
            VALUES (
              ${r.id}::uuid, ${orgId}::uuid, ${pcy2026Row.pcy_id}::uuid, ${r.empId}::uuid, ${r.ouId}::uuid, ${r.mgrEmpId}::uuid,
              ${r.status}, ${r.selfSummary}, ${r.selfScore},
              ${r.selfScore !== null ? "2026-06-08T08:00:00.000Z" : null}::timestamptz,
              ${r.mgrSummary}, ${r.mgrStrengths}, ${r.mgrGrowth},
              ${r.mgrScore}, ${r.mgrBand},
              ${r.mgrScore !== null ? perfManagerUsrId : null}::uuid,
              ${r.mgrScore !== null ? "2026-06-15T09:00:00.000Z" : null}::timestamptz,
              ${r.calScore}, ${r.calBand}, ${r.calNotes},
              ${r.locked ? ownerUsrId : null}::uuid,
              ${r.locked ? "2026-06-20T10:00:00.000Z" : null}::timestamptz,
              ${r.locked}
            )
            ON CONFLICT (prv_org_id, prv_pcy_id, prv_emp_id) DO NOTHING
          `;
        }
      }

      // =========================================================================
      // Structured Offboarding, IT Asset Custody, Exit Clearance & DOLE COE Seed
      // Uses ON CONFLICT DO NOTHING on completed cases so re-runs stay idempotent
      // and never fire trg_offboarding_cases_completed_immutable.
      // Never alters the active login state of any of the 7 E2E login accounts.
      // =========================================================================
      const buildSeedCoePdfBuffer = (params) => {
        const lines = [
          "CERTIFICATE OF EMPLOYMENT",
          "Issued pursuant to PH DOLE Labor Advisory No. 06-20",
          "================================================================================",
          "",
          "Employer Legal Name        : CebuWave Operations Inc.",
          `COE Reference Number       : ${params.coeRef}`,
          `Vault Document ID          : ${params.docId}`,
          `Offboarding Case Ref       : ${params.caseId}`,
          "Issued At (UTC)            : 2022-05-18T08:00:00.000Z",
          "",
          "--------------------------------------------------------------------------------",
          "",
          "TO WHOM IT MAY CONCERN:",
          "",
          "This is to certify that the individual identified below was employed with",
          "CebuWave Operations Inc. under the following official service record:",
          "",
          `Employee Full Name         : ${params.empName}`,
          `Employee Code              : ${params.empCode}`,
          `Position / Job Title       : ${params.jobTitle}`,
          `Organization Unit          : ${params.ouName}`,
          `Employment Start Date      : ${params.startDate}`,
          `Last Working / End Date    : ${params.endDate}`,
          "",
          "This certification is issued solely as an official record of employment",
          "duration and designation in compliance with statutory labor guidance.",
          "It is issued upon request for lawful employment or verification purposes.",
          "",
          "--------------------------------------------------------------------------------",
          "",
          "Authorized Signatory       : Elena Reyes",
          "Signatory Role             : Organization Owner",
          "Issuing Organization       : CebuWave Operations Inc.",
          "",
          "--------------------------------------------------------------------------------",
          "ARCHIVAL & INTEGRITY METADATA",
          "Retention Class            : CIVIL_CONTRACT_4Y (Civil Code Art. 1146)",
          `Verification Scope         : ${params.coeRef}:CIVIL_CONTRACT_4Y`,
          "Synthetic local/dev archived COE stored in private Cloudflare R2.",
        ];
        const contentLines = ["BT", "/F1 10 Tf", "48 750 Td", "13 TL"];
        for (let i = 0; i < lines.length; i += 1) {
          const safe = escapePdfText(lines[i]);
          contentLines.push(i === 0 ? `(${safe}) Tj` : `T* (${safe}) Tj`);
        }
        contentLines.push("ET");
        const streamData = contentLines.join("\n");
        const objects = [
          "<< /Type /Catalog /Pages 2 0 R >>",
          "<< /Type /Pages /Kids [5 0 R] /Count 1 >>",
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
          `<< /Length ${Buffer.byteLength(streamData, "latin1")} >>\nstream\n${streamData}\nendstream`,
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>",
        ];
        const chunks = ["%PDF-1.4\n"];
        const offsets = [0];
        let byteOffset = Buffer.byteLength(chunks[0], "latin1");
        for (let i = 0; i < objects.length; i += 1) {
          offsets.push(byteOffset);
          const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
          chunks.push(entry);
          byteOffset += Buffer.byteLength(entry, "latin1");
        }
        const xrefStart = byteOffset;
        const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
        for (let i = 1; i <= objects.length; i += 1) {
          xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
        }
        const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
        return Buffer.from(chunks.join("") + xrefLines.join("") + trailer, "latin1");
      };

      const e4OpsOuId = ouIdByPath.get("/hq/operations/");
      const e4FinOuId = ouIdByPath.get("/hq/finance/");
      const e4BeaEmpId = empIdByKey.get("employee");
      const e4HannahEmpId = empIdByKey.get("hannah");
      const e4JericEmpId = empIdByKey.get("jeric");
      const e4LourdesEmpId = empIdByKey.get("lourdes");
      const e4RafaelEmpId = empIdByKey.get("manager");

      // 5 IT assets across Operations & Finance OUs
      const assetSeeds = [
        {
          id: "88888888-8888-4888-8888-000000007001",
          tag: "AST-CW-001",
          category: "LAPTOP",
          model: "ThinkPad T14 Gen 5 (16GB / 512GB)",
          serial: "CW-SN-T14-001",
          status: "ASSIGNED",
          empId: e4BeaEmpId,
          ouId: e4OpsOuId,
          assignedAt: "2026-07-10T01:00:00.000Z",
          returnedAt: null,
          condition: null,
          valueCentavos: 6800000,
          notes: "Assigned at Day-1 Operations onboarding.",
        },
        {
          id: "88888888-8888-4888-8888-000000007002",
          tag: "AST-CW-002",
          category: "HARDWARE_SECURITY_KEY",
          model: "YubiKey 5C NFC Enterprise Key",
          serial: "CW-SN-YK-002",
          status: "ASSIGNED",
          empId: e4HannahEmpId,
          ouId: e4FinOuId,
          assignedAt: "2026-07-26T02:00:00.000Z",
          returnedAt: null,
          condition: null,
          valueCentavos: 450000,
          notes: "Finance & Treasury custody item.",
        },
        {
          id: "88888888-8888-4888-8888-000000007003",
          tag: "AST-CW-003",
          category: "ACCESS_BADGE",
          model: "CebuWave HQ RFID Facility Badge",
          serial: "CW-SN-BDG-003",
          status: "RETURNED",
          empId: null,
          ouId: e4OpsOuId,
          assignedAt: "2020-02-01T01:00:00.000Z",
          returnedAt: "2022-05-15T08:00:00.000Z",
          condition: "Good condition — returned by Lourdes Pascual (CW-010)",
          valueCentavos: 85000,
          notes: "Returned during completed exit clearance.",
        },
        {
          id: "88888888-8888-4888-8888-000000007004",
          tag: "AST-CW-004",
          category: "LAPTOP",
          model: "Latitude 5450 (16GB / 512GB)",
          serial: "CW-SN-L54-004",
          status: "RETURN_PENDING",
          empId: e4JericEmpId,
          ouId: e4OpsOuId,
          assignedAt: "2025-03-01T01:00:00.000Z",
          returnedAt: null,
          condition: null,
          valueCentavos: 6200000,
          notes: "Awaiting physical check-in for active exit clearance.",
        },
        {
          id: "88888888-8888-4888-8888-000000007005",
          tag: "AST-CW-005",
          category: "MONITOR",
          model: "Dell UltraSharp U2424H 24-inch",
          serial: "CW-SN-MON-005",
          status: "AVAILABLE",
          empId: null,
          ouId: e4OpsOuId,
          assignedAt: null,
          returnedAt: null,
          condition: null,
          valueCentavos: 1850000,
          notes: "Spare monitor in Operations stockroom.",
        },
      ];

      for (const a of assetSeeds) {
        if (!a.ouId) continue;
        await tx`
          INSERT INTO public.it_assets (
            ast_id, ast_org_id, ast_asset_tag, ast_category, ast_model_name,
            ast_serial_number, ast_status, ast_assigned_emp_id, ast_assigned_ou_id,
            ast_assigned_at, ast_returned_at, ast_return_condition,
            ast_replacement_value_centavos, ast_notes, ast_created_by_usr_id
          )
          VALUES (
            ${a.id}::uuid, ${orgId}::uuid, ${a.tag}, ${a.category}, ${a.model},
            ${a.serial}, ${a.status}, ${a.empId ? a.empId : null}::uuid, ${a.ouId}::uuid,
            ${a.assignedAt}::timestamptz, ${a.returnedAt}::timestamptz, ${a.condition},
            ${a.valueCentavos}, ${a.notes}, ${ownerUsrId}::uuid
          )
          ON CONFLICT (ast_org_id, ast_asset_tag) DO NOTHING
        `;
      }

      // COMPLETED offboarding case for already-terminated Lourdes Pascual (CW-010) + real R2 COE PDF
      if (e4LourdesEmpId && e4OpsOuId) {
        const lourdesCaseId = "88888888-8888-4888-8888-000000007101";
        const lourdesCoeDocId = "88888888-8888-4888-8888-000000007301";
        const coeRef = "COE-2022-CW-010-SEED01";
        const coeFileName = "coe-CW-010-2022-05-15.pdf";
        const coeStorageKey = `tenants/${orgId}/employees/${e4LourdesEmpId}/docs/${lourdesCoeDocId}/${coeFileName}`;
        const coePdfBuffer = buildSeedCoePdfBuffer({
          coeRef,
          docId: lourdesCoeDocId,
          caseId: lourdesCaseId,
          empName: "Lourdes Pascual",
          empCode: "CW-010",
          jobTitle: "Support Analyst",
          ouName: "Operations Division",
          startDate: "2020-02-01",
          endDate: "2022-05-15",
        });
        const coeSha256 = sha256BufferHex(coePdfBuffer);

        cleanStorageSeedDocs.push({
          id: lourdesCoeDocId,
          storageKey: coeStorageKey,
          buffer: coePdfBuffer,
          mimeType: "application/pdf",
          byteLength: coePdfBuffer.byteLength,
          sha256: coeSha256,
        });

        await tx`
          INSERT INTO public.employee_documents (
            doc_id, doc_org_id, doc_emp_id, doc_ou_id, doc_tpl_id,
            doc_title, doc_category, doc_is_health_spi, doc_status, doc_av_scan_status,
            doc_retention_class, doc_retention_until, doc_storage_object_key,
            doc_file_name, doc_mime_type, doc_file_bytes, doc_sha256_hash,
            doc_submitted_at, doc_verified_by_mem_id, doc_verified_at
          )
          VALUES (
            ${lourdesCoeDocId}::uuid, ${orgId}::uuid, ${e4LourdesEmpId}::uuid, ${e4OpsOuId}::uuid, NULL,
            'Certificate of Employment — Lourdes Pascual (CW-010)', 'CERTIFICATE_OF_EMPLOYMENT', false, 'VERIFIED', 'CLEAN',
            'CIVIL_CONTRACT_4Y', '2026-05-15'::date, ${coeStorageKey},
            ${coeFileName}, 'application/pdf', ${coePdfBuffer.byteLength}, ${coeSha256},
            '2022-05-18T08:00:00.000Z'::timestamptz, ${ownerMemId}::uuid, '2022-05-18T08:00:00.000Z'::timestamptz
          )
          ON CONFLICT (doc_id) DO NOTHING
        `;

        // ON CONFLICT DO NOTHING prevents re-runs from firing trg_offboarding_cases_completed_immutable
        await tx`
          INSERT INTO public.offboarding_cases (
            ofb_id, ofb_org_id, ofb_emp_id, ofb_ou_id, ofb_manager_emp_id, ofb_successor_emp_id,
            ofb_reason, ofb_notice_date, ofb_last_working_date, ofb_final_pay_due_date,
            ofb_status, ofb_kill_switch_executed_at, ofb_kill_switch_by_usr_id,
            ofb_final_pay_cleared_at, ofb_final_pay_cleared_by_usr_id,
            ofb_final_pay_prp_id, ofb_unreturned_asset_deduction_centavos,
            ofb_coe_doc_id, ofb_coe_pdf_sha256, ofb_coe_issued_at,
            ofb_exit_notes, ofb_created_by_usr_id, ofb_completed_at
          )
          VALUES (
            ${lourdesCaseId}::uuid, ${orgId}::uuid, ${e4LourdesEmpId}::uuid, ${e4OpsOuId}::uuid,
            ${e4RafaelEmpId ? e4RafaelEmpId : null}::uuid, NULL,
            'VOLUNTARY_RESIGNATION', '2022-04-15'::date, '2022-05-15'::date, '2022-06-14'::date,
            'COMPLETED', '2022-05-15T09:00:00.000Z'::timestamptz, ${ownerUsrId}::uuid,
            '2022-05-17T06:00:00.000Z'::timestamptz, ${ownerUsrId}::uuid,
            NULL, 0,
            ${lourdesCoeDocId}::uuid, ${coeSha256}, '2022-05-18T08:00:00.000Z'::timestamptz,
            'All operational queues handed over and HQ badge returned.', ${ownerUsrId}::uuid, '2022-05-18T07:30:00.000Z'::timestamptz
          )
          ON CONFLICT (ofb_id) DO NOTHING
        `;

        const lourdesClearances = [
          { id: "88888888-8888-4888-8888-000000007201", dept: "IT_ASSETS", note: "HQ access badge returned in good condition." },
          { id: "88888888-8888-4888-8888-000000007202", dept: "FINANCE", note: "Zero outstanding cash advances or loans." },
          { id: "88888888-8888-4888-8888-000000007203", dept: "MANAGER_HANDOVER", note: "Queue documentation transitioned cleanly." },
          { id: "88888888-8888-4888-8888-000000007204", dept: "HR_DOCUMENTS", note: "Exit interview and 201 retention clocks updated." },
        ];
        for (const clr of lourdesClearances) {
          await tx`
            INSERT INTO public.offboarding_clearances (
              clr_id, clr_org_id, clr_ofb_id, clr_emp_id, clr_ou_id,
              clr_department, clr_status, clr_signoff_notes,
              clr_signed_off_by_usr_id, clr_signed_off_at
            )
            VALUES (
              ${clr.id}::uuid, ${orgId}::uuid, ${lourdesCaseId}::uuid, ${e4LourdesEmpId}::uuid, ${e4OpsOuId}::uuid,
              ${clr.dept}, 'CLEARED', ${clr.note},
              ${ownerUsrId}::uuid, '2022-05-17T05:00:00.000Z'::timestamptz
            )
            ON CONFLICT (clr_org_id, clr_ofb_id, clr_department) DO NOTHING
          `;
        }
      }

      // Active IN_CLEARANCE case for non-login Ops employee Jeric Bautista (CW-006)
      // Leaves Jeric ACTIVE and kill-switch unexecuted so existing roster/payroll/perf fixtures remain valid.
      if (e4JericEmpId && e4OpsOuId) {
        const jericCaseId = "88888888-8888-4888-8888-000000007102";
        await tx`
          INSERT INTO public.offboarding_cases (
            ofb_id, ofb_org_id, ofb_emp_id, ofb_ou_id, ofb_manager_emp_id, ofb_successor_emp_id,
            ofb_reason, ofb_notice_date, ofb_last_working_date, ofb_final_pay_due_date,
            ofb_status, ofb_exit_notes, ofb_created_by_usr_id
          )
          VALUES (
            ${jericCaseId}::uuid, ${orgId}::uuid, ${e4JericEmpId}::uuid, ${e4OpsOuId}::uuid,
            ${e4RafaelEmpId ? e4RafaelEmpId : null}::uuid, NULL,
            'VOLUNTARY_RESIGNATION', '2026-12-01'::date, '2026-12-31'::date, '2027-01-30'::date,
            'IN_CLEARANCE', 'Scheduled handover for Operations queue coverage prior to last working day.', ${ownerUsrId}::uuid
          )
          ON CONFLICT (ofb_id) DO NOTHING
        `;

        const jericClearances = [
          { id: "88888888-8888-4888-8888-000000007211", dept: "IT_ASSETS", status: "PENDING", note: "Awaiting return of Latitude 5450 (AST-CW-004).", signedBy: null, signedAt: null },
          { id: "88888888-8888-4888-8888-000000007212", dept: "FINANCE", status: "PENDING", note: "Pending final expense reconciliation.", signedBy: null, signedAt: null },
          { id: "88888888-8888-4888-8888-000000007213", dept: "MANAGER_HANDOVER", status: "PENDING", note: "Pending knowledge transfer sign-off.", signedBy: null, signedAt: null },
          { id: "88888888-8888-4888-8888-000000007214", dept: "HR_DOCUMENTS", status: "CLEARED", note: "Exit documentation checklist acknowledged.", signedBy: ownerUsrId, signedAt: "2026-12-10T04:00:00.000Z" },
        ];
        for (const clr of jericClearances) {
          await tx`
            INSERT INTO public.offboarding_clearances (
              clr_id, clr_org_id, clr_ofb_id, clr_emp_id, clr_ou_id,
              clr_department, clr_status, clr_signoff_notes,
              clr_signed_off_by_usr_id, clr_signed_off_at
            )
            VALUES (
              ${clr.id}::uuid, ${orgId}::uuid, ${jericCaseId}::uuid, ${e4JericEmpId}::uuid, ${e4OpsOuId}::uuid,
              ${clr.dept}, ${clr.status}, ${clr.note},
              ${clr.signedBy ? clr.signedBy : null}::uuid, ${clr.signedAt}::timestamptz
            )
            ON CONFLICT (clr_org_id, clr_ofb_id, clr_department) DO NOTHING
          `;
        }
      }

      // E5. Enterprise SSO & SCIM 2.0 Staging Fixtures (idempotent, zero committed private keys,
      //     idp_enforce_sso_only = false so all 7 existing password + TOTP E2E logins remain untouched)
      const runtimeSamlCert = generateRuntimePublicSamlCert("okta-saml.cebuwave.example");
      const scimActiveHash = createHash("sha256")
        .update("loombrace-dev-seed-scim-okta-sync-v1", "utf8")
        .digest("hex");
      const scimRevokedHash = createHash("sha256")
        .update("loombrace-dev-seed-scim-legacy-aad-v1", "utf8")
        .digest("hex");

      await tx`
        INSERT INTO public.identity_providers (
          idp_id,
          idp_org_id,
          idp_dmn_id,
          idp_protocol,
          idp_display_name,
          idp_status,
          idp_enforce_sso_only,
          idp_jit_provisioning_enabled,
          idp_oidc_issuer_url,
          idp_oidc_client_id,
          idp_oidc_authorization_endpoint,
          idp_oidc_token_endpoint,
          idp_oidc_jwks_uri,
          idp_oidc_scopes,
          idp_created_by_usr_id,
          idp_updated_by_usr_id,
          idp_last_verified_at
        )
        VALUES (
          '88888888-8888-4888-8888-000000008501'::uuid,
          ${orgId}::uuid,
          ${domainSeedId}::uuid,
          'OIDC',
          'CebuWave Entra ID (Staging)',
          'ACTIVE',
          false,
          false,
          'https://entra-staging.cebuwave.example',
          'cebuwave-entra-staging-client',
          'https://entra-staging.cebuwave.example/authorize',
          'https://entra-staging.cebuwave.example/token',
          'https://entra-staging.cebuwave.example/jwks.json',
          'openid email profile',
          ${ownerUsrId}::uuid,
          ${ownerUsrId}::uuid,
          now()
        )
        ON CONFLICT (idp_org_id, idp_dmn_id, idp_protocol) DO NOTHING
      `;

      await tx`
        INSERT INTO public.identity_providers (
          idp_id,
          idp_org_id,
          idp_dmn_id,
          idp_protocol,
          idp_display_name,
          idp_status,
          idp_enforce_sso_only,
          idp_jit_provisioning_enabled,
          idp_saml_entity_id,
          idp_saml_sso_url,
          idp_saml_x509_cert_pem,
          idp_saml_cert_sha256,
          idp_created_by_usr_id,
          idp_updated_by_usr_id
        )
        VALUES (
          '88888888-8888-4888-8888-000000008502'::uuid,
          ${orgId}::uuid,
          ${domainSeedId}::uuid,
          'SAML_2_0',
          'CebuWave Okta SAML',
          'DRAFT',
          false,
          false,
          'https://okta-staging.cebuwave.example/saml/metadata',
          'https://okta-staging.cebuwave.example/saml/sso',
          ${runtimeSamlCert.certPem},
          ${runtimeSamlCert.sha256Fingerprint},
          ${ownerUsrId}::uuid,
          ${ownerUsrId}::uuid
        )
        ON CONFLICT (idp_org_id, idp_dmn_id, idp_protocol) DO NOTHING
      `;

      await tx`
        INSERT INTO public.scim_tokens (
          scm_id,
          scm_org_id,
          scm_name,
          scm_token_prefix,
          scm_token_hash,
          scm_status,
          scm_expires_at,
          scm_created_by_usr_id
        )
        VALUES (
          '88888888-8888-4888-8888-000000008503'::uuid,
          ${orgId}::uuid,
          'Okta Directory Sync',
          'lb_scim_cw01',
          ${scimActiveHash},
          'ACTIVE',
          now() + interval '180 days',
          ${ownerUsrId}::uuid
        )
        ON CONFLICT (scm_token_hash) DO NOTHING
      `;

      await tx`
        INSERT INTO public.scim_tokens (
          scm_id,
          scm_org_id,
          scm_name,
          scm_token_prefix,
          scm_token_hash,
          scm_status,
          scm_revoked_by_usr_id,
          scm_revoked_at,
          scm_created_by_usr_id
        )
        VALUES (
          '88888888-8888-4888-8888-000000008504'::uuid,
          ${orgId}::uuid,
          'Legacy Azure AD Sync',
          'lb_scim_cw00',
          ${scimRevokedHash},
          'REVOKED',
          ${ownerUsrId}::uuid,
          now() - interval '30 days',
          ${ownerUsrId}::uuid
        )
        ON CONFLICT (scm_token_hash) DO NOTHING
      `;

      // Idempotent Employee Handbook seed for CebuWave Operations Inc.
      // Leaves org_ai_features_enabled = false, 0 active PIA rows, 0 ai_handbook_queries,
      // and all 19 R2 binaries completely untouched.
      const [existingHandbook] = await tx`
        SELECT ahd_id
        FROM public.ai_handbook_documents
        WHERE ahd_org_id = ${orgId}::uuid
          AND ahd_slug = 'cebuwave-employee-handbook'
          AND ahd_status = 'PUBLISHED'
        LIMIT 1
      `;

      if (!existingHandbook) {
        const handbookDocId = "88888888-8888-4888-8888-000000009101";
        const handbookSections = [
          {
            heading: "Service Incentive Leave and Time Off",
            content:
              "Under Philippine Labor Code Art. 95, eligible employees who have rendered at least one year of service receive five days of paid Service Incentive Leave (SIL) annually. Requests for scheduled vacation or SIL should be submitted in advance through the Leave & Time Off workspace tab so managers can maintain shift coverage. Unused SIL balances follow company monetization and carry-over policy.",
            keywords: [
              "leave",
              "sil",
              "service",
              "incentive",
              "vacation",
              "time",
              "off",
              "annual",
              "monetization",
              "philippine",
              "labor",
            ],
          },
          {
            heading: "Shift Hours, Duty-Free Meal Periods, and Paid Breaks",
            content:
              "Regular shifts include a 60-minute duty-free unpaid meal period scheduled before the fifth continuous hour of work (300 minutes from clock-in). Short rest breaks between 5 and 20 minutes are non-deductible paid working time under Omnibus Rules Book III Rule I Sec. 7. Employees working between 22:00 and 06:00 local shift time earn Night Shift Differential (NSD) of at least 10 percent.",
            keywords: [
              "shift",
              "meal",
              "break",
              "breaks",
              "paid",
              "duty-free",
              "short",
              "nsd",
              "night",
              "differential",
              "clock-in",
              "minutes",
            ],
          },
          {
            heading: "Remote and Hybrid Work Guidelines",
            content:
              "Approved remote or hybrid work arrangements require reliable internet connectivity, a quiet workspace suitable for confidential tasks, and daily attendance tracking inside the assigned shift window. Team members must lock their workstation screens when stepping away, avoid unsecured public Wi-Fi without an approved VPN, and report connectivity outages to their supervisor promptly.",
            keywords: [
              "remote",
              "hybrid",
              "work",
              "vpn",
              "wifi",
              "connectivity",
              "screen",
              "lock",
              "attendance",
              "supervisor",
              "wfh",
            ],
          },
          {
            heading: "Data Privacy, Security, and Accountable Access",
            content:
              "All CebuWave team members must protect personal data in accordance with the Data Privacy Act of 2012 (RA 10173). Never share passwords, authenticator codes, or employee government IDs via chat or unsecured email. Medical records and Pre-Employment Medical Examination (PEME) documents are Sensitive Personal Information isolated strictly to authorized HR personnel. Report suspected privacy incidents immediately to the Data Protection Officer.",
            keywords: [
              "privacy",
              "security",
              "ra",
              "10173",
              "password",
              "mfa",
              "peme",
              "medical",
              "incident",
              "dpo",
              "data",
              "breach",
            ],
          },
        ];

        const handbookMarkdown = handbookSections
          .map((sec) => `## ${sec.heading}\n\n${sec.content}`)
          .join("\n\n")
          .trim();
        const handbookSha256 = sha256BufferHex(
          Buffer.from(handbookMarkdown, "utf8")
        );

        await tx`
          INSERT INTO public.ai_handbook_documents (
            ahd_id,
            ahd_org_id,
            ahd_ou_id,
            ahd_slug,
            ahd_title,
            ahd_category,
            ahd_version_label,
            ahd_audience_scope,
            ahd_effective_date,
            ahd_source_markdown,
            ahd_content_sha256,
            ahd_chunk_count,
            ahd_status,
            ahd_authored_by_usr_id
          )
          VALUES (
            ${handbookDocId}::uuid,
            ${orgId}::uuid,
            NULL,
            'cebuwave-employee-handbook',
            'CebuWave Employee Handbook',
            'EMPLOYEE_HANDBOOK',
            'v1.0',
            'ALL_ACTIVE_STAFF',
            '2026-01-01',
            ${handbookMarkdown},
            ${handbookSha256},
            0,
            'DRAFT',
            ${ownerUsrId}::uuid
          )
          ON CONFLICT (ahd_id) DO NOTHING
        `;

        const [draftCheck] = await tx`
          SELECT ahd_status
          FROM public.ai_handbook_documents
          WHERE ahd_id = ${handbookDocId}::uuid
          LIMIT 1
        `;

        if (draftCheck?.ahd_status === "DRAFT") {
          for (let i = 0; i < handbookSections.length; i += 1) {
            const sec = handbookSections[i];
            const chunkId = `88888888-8888-4888-8888-00000000920${i + 1}`;
            const chunkDigest = sha256BufferHex(
              Buffer.from(`${i}|${sec.heading}|${sec.content}`, "utf8")
            );
            const tokenCount = Math.max(
              1,
              sec.content.split(/\s+/).filter(Boolean).length
            );
            await tx`
              INSERT INTO public.ai_handbook_chunks (
                ahc_id,
                ahc_org_id,
                ahc_ahd_id,
                ahc_chunk_index,
                ahc_section_heading,
                ahc_content_text,
                ahc_content_sha256,
                ahc_token_count,
                ahc_keywords_json
              )
              VALUES (
                ${chunkId}::uuid,
                ${orgId}::uuid,
                ${handbookDocId}::uuid,
                ${i},
                ${sec.heading},
                ${sec.content},
                ${chunkDigest},
                ${tokenCount},
                ${JSON.stringify(sec.keywords)}::jsonb
              )
              ON CONFLICT (ahc_ahd_id, ahc_chunk_index) DO NOTHING
            `;
          }

          await tx`
            UPDATE public.ai_handbook_documents
            SET
              ahd_chunk_count = ${handbookSections.length},
              ahd_status = 'PUBLISHED',
              ahd_published_by_usr_id = ${ownerUsrId}::uuid,
              ahd_published_at = now(),
              ahd_updated_at = now()
            WHERE ahd_id = ${handbookDocId}::uuid
              AND ahd_status = 'DRAFT'
          `;
        }
      }

      return {
        orgId,
        orgUnitCount: ouIdByPath.size,
        groupCount: groupIdByCode.size,
        tenantAccountCount: tenantAccounts.length,
        employeeCount: empIdByKey.size,
        cleanStorageSeedDocs,
      };
    });

    // 3. Idempotently upsert Mactan Peak Support Corp. (`mactanpeak`) + Platform Superadmin outbox/audit fixtures
    const superadminUsrId = userIdByKey.get("superadmin");
    const mactanOwnerUsrId = "99999999-9999-4999-8999-000000000301";
    const mactanReportUsrId = "99999999-9999-4999-8999-000000000302";

    const mactanUsers = [
      {
        usrId: mactanOwnerUsrId,
        accountRowId: "99999999-9999-4999-8999-000000000303",
        twoFactorRowId: "99999999-9999-4999-8999-000000000304",
        email: "carlos.dy@mactanpeak.example",
        name: "Carlos Dy",
        aal2Enrolled: true,
        totpRawAscii: "loombrace-dev-totp-mactan-own",
        backupCodes: ["MCT01-AAA01", "MCT01-BBB02"],
      },
      {
        usrId: mactanReportUsrId,
        accountRowId: "99999999-9999-4999-8999-000000000305",
        twoFactorRowId: null,
        email: "marisol.tan@mactanpeak.example",
        name: "Marisol Tan",
        aal2Enrolled: false,
        totpRawAscii: null,
        backupCodes: null,
      },
    ];

    const resolvedMactanUserIds = new Map();
    for (const acc of mactanUsers) {
      const [userRow] = await sql`
        INSERT INTO public.users (
          usr_id,
          usr_name,
          usr_email,
          usr_email_verified,
          usr_two_factor_enabled,
          usr_is_platform_superadmin
        )
        VALUES (
          ${acc.usrId}::uuid,
          ${acc.name},
          ${acc.email},
          true,
          ${acc.aal2Enrolled},
          false
        )
        ON CONFLICT (usr_email) DO UPDATE SET
          usr_name = EXCLUDED.usr_name,
          usr_email_verified = true,
          usr_two_factor_enabled = EXCLUDED.usr_two_factor_enabled,
          usr_is_platform_superadmin = false,
          usr_updated_at = now()
        RETURNING usr_id
      `;
      resolvedMactanUserIds.set(acc.email, userRow.usr_id);

      await sql`
        INSERT INTO public.accounts (
          acc_id,
          acc_usr_id,
          acc_account_id,
          acc_provider_id,
          acc_password
        )
        VALUES (
          ${acc.accountRowId}::uuid,
          ${userRow.usr_id}::uuid,
          ${userRow.usr_id},
          'credential',
          ${hashedPassphrase}
        )
        ON CONFLICT (acc_provider_id, acc_account_id) DO UPDATE SET
          acc_password = EXCLUDED.acc_password,
          acc_updated_at = now()
      `;

      if (acc.aal2Enrolled && acc.totpRawAscii && acc.backupCodes) {
        const encryptedSecret = await symmetricEncrypt({
          key: authSecret,
          data: acc.totpRawAscii,
        });
        const encryptedBackupCodes = await symmetricEncrypt({
          key: authSecret,
          data: JSON.stringify(acc.backupCodes),
        });
        await sql`
          INSERT INTO public.two_factors (
            tfa_id,
            tfa_usr_id,
            tfa_secret,
            tfa_backup_codes,
            tfa_verified,
            tfa_failed_verification_count,
            tfa_locked_until
          )
          VALUES (
            ${acc.twoFactorRowId}::uuid,
            ${userRow.usr_id}::uuid,
            ${encryptedSecret},
            ${encryptedBackupCodes},
            true,
            0,
            NULL
          )
          ON CONFLICT (tfa_usr_id) DO UPDATE SET
            tfa_secret = EXCLUDED.tfa_secret,
            tfa_backup_codes = EXCLUDED.tfa_backup_codes,
            tfa_verified = true,
            tfa_failed_verification_count = 0,
            tfa_locked_until = NULL,
            tfa_updated_at = now()
        `;
      }
    }

    const mactanSummary = await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.bypass_rls', 'on', true)`;

      const [mactanOrg] = await tx`
        INSERT INTO public.organizations (
          org_id,
          org_slug,
          org_name,
          org_jurisdiction,
          org_default_timezone,
          org_email_policy,
          org_is_sandbox,
          org_ai_features_enabled,
          org_setup_completed_at,
          org_dpo_contact_email
        )
        VALUES (
          '99999999-9999-4999-8999-000000000001'::uuid,
          'mactanpeak',
          'Mactan Peak Support Corp.',
          'PH',
          'Asia/Manila',
          'CORPORATE_DOMAIN_ONLY',
          false,
          false,
          now(),
          'carlos.dy@mactanpeak.example'
        )
        ON CONFLICT (org_slug) DO UPDATE SET
          org_name = EXCLUDED.org_name,
          org_email_policy = EXCLUDED.org_email_policy,
          org_dpo_contact_email = EXCLUDED.org_dpo_contact_email,
          org_updated_at = now()
        RETURNING org_id
      `;

      const mOrgId = mactanOrg.org_id;

      await tx`
        INSERT INTO public.organization_domains (
          dmn_id,
          dmn_org_id,
          dmn_hostname,
          dmn_is_verified,
          dmn_verification_token,
          dmn_verification_expires_at,
          dmn_verified_at
        )
        VALUES (
          '99999999-9999-4999-8999-000000000002'::uuid,
          ${mOrgId}::uuid,
          'mactanpeak.example',
          true,
          'loombrace-dev-dns-verify-mactanpeak',
          now() + interval '365 days',
          now()
        )
        ON CONFLICT (dmn_hostname) DO UPDATE SET
          dmn_is_verified = true,
          dmn_verified_at = COALESCE(public.organization_domains.dmn_verified_at, now()),
          dmn_updated_at = now()
      `;

      await tx`
        INSERT INTO public.organization_entitlements (
          ent_id,
          ent_org_id,
          ent_status,
          ent_max_active_employees,
          ent_max_org_units,
          ent_max_storage_bytes,
          ent_max_file_bytes,
          ent_max_outbound_emails,
          ent_can_use_webhooks,
          ent_can_use_custom_groups,
          ent_can_use_corporate_domain_lock,
          ent_can_use_bulk_csv,
          ent_trial_extended,
          ent_expires_at
        )
        VALUES (
          '99999999-9999-4999-8999-000000000003'::uuid,
          ${mOrgId}::uuid,
          'GUIDED_PILOT',
          50,
          15,
          26843545600,
          10485760,
          2500,
          true,
          true,
          true,
          true,
          false,
          now() + interval '30 days'
        )
        ON CONFLICT (ent_org_id) DO UPDATE SET
          ent_status = EXCLUDED.ent_status,
          ent_max_active_employees = EXCLUDED.ent_max_active_employees,
          ent_max_storage_bytes = EXCLUDED.ent_max_storage_bytes,
          ent_max_file_bytes = EXCLUDED.ent_max_file_bytes,
          ent_max_outbound_emails = EXCLUDED.ent_max_outbound_emails,
          ent_updated_at = now()
      `;

      await tx`
        INSERT INTO public.subscriptions (
          sub_id,
          sub_org_id,
          sub_provider,
          sub_status,
          sub_billing_interval,
          sub_currency,
          sub_seat_quantity,
          sub_invoice_ref,
          sub_last_provider_event_id,
          sub_current_period_start,
          sub_current_period_end
        )
        VALUES (
          '99999999-9999-4999-8999-000000000004'::uuid,
          ${mOrgId}::uuid,
          'OFFLINE_INVOICE',
          'PILOT',
          'MONTHLY',
          'PHP',
          50,
          'PILOT-MACTAN-2026',
          'offline:pilot-mactan-2026',
          now(),
          now() + interval '30 days'
        )
        ON CONFLICT (sub_id) DO NOTHING
      `;

      const [mHqOu] = await tx`
        INSERT INTO public.org_units (
          ou_id,
          ou_org_id,
          ou_parent_ou_id,
          ou_name,
          ou_slug,
          ou_materialized_path,
          ou_depth,
          ou_is_root,
          ou_default_timezone
        )
        VALUES (
          '99999999-9999-4999-8999-000000000011'::uuid,
          ${mOrgId}::uuid,
          NULL,
          'Headquarters',
          'hq',
          '/hq/',
          0,
          true,
          'Asia/Manila'
        )
        ON CONFLICT (ou_org_id, ou_materialized_path) DO UPDATE SET
          ou_name = EXCLUDED.ou_name,
          ou_archived_at = NULL,
          ou_updated_at = now()
        RETURNING ou_id
      `;

      const mGroupIdByCode = new Map();
      for (let idx = 0; idx < PERMISSION_GROUP_SEEDS.length; idx += 1) {
        const grp = PERMISSION_GROUP_SEEDS[idx];
        const mGrpUuid = `99999999-9999-4999-8999-00000000010${idx + 1}`;
        const [gRow] = await tx`
          INSERT INTO public.permission_groups (
            grp_id,
            grp_org_id,
            grp_code,
            grp_name,
            grp_description,
            grp_privilege_rank,
            grp_is_system,
            grp_capabilities_json
          )
          VALUES (
            ${mGrpUuid}::uuid,
            ${mOrgId}::uuid,
            ${grp.code},
            ${grp.name},
            ${grp.description},
            ${grp.rank},
            true,
            ${JSON.stringify(grp.capabilities)}::jsonb
          )
          ON CONFLICT (grp_org_id, grp_code) DO UPDATE SET
            grp_name = EXCLUDED.grp_name,
            grp_capabilities_json = EXCLUDED.grp_capabilities_json,
            grp_updated_at = now()
          RETURNING grp_id
        `;
        mGroupIdByCode.set(grp.code, gRow.grp_id);
      }

      const [existingMPol] = await tx`
        SELECT pol_id FROM public.shift_policies
        WHERE pol_org_id = ${mOrgId}::uuid AND pol_is_default = true
        LIMIT 1
      `;
      if (!existingMPol) {
        await tx`
          INSERT INTO public.shift_policies (
            pol_id,
            pol_org_id,
            pol_name,
            pol_is_default,
            pol_iana_timezone,
            pol_prompt_mode,
            pol_meal_min_mins,
            pol_meal_max_offset_mins,
            pol_short_break_mins,
            pol_short_break_count
          )
          VALUES (
            '99999999-9999-4999-8999-000000000201'::uuid,
            ${mOrgId}::uuid,
            'Day Operations Shift (09:00–18:00)',
            true,
            'Asia/Manila',
            'GUIDED',
            60,
            300,
            15,
            2
          )
          ON CONFLICT (pol_id) DO NOTHING
        `;
      }

      const carlosUsrId = resolvedMactanUserIds.get("carlos.dy@mactanpeak.example");
      const marisolUsrId = resolvedMactanUserIds.get("marisol.tan@mactanpeak.example");

      const [carlosMem] = await tx`
        INSERT INTO public.organization_memberships (
          mem_id,
          mem_org_id,
          mem_usr_id,
          mem_base_access_level,
          mem_primary_grp_id,
          mem_is_dpo,
          mem_status,
          mem_idle_timeout_mins
        )
        VALUES (
          '99999999-9999-4999-8999-000000000311'::uuid,
          ${mOrgId}::uuid,
          ${carlosUsrId}::uuid,
          'ORG_OWNER',
          ${mGroupIdByCode.get("ORG_OWNER")}::uuid,
          true,
          'ACTIVE',
          30
        )
        ON CONFLICT (mem_org_id, mem_usr_id) DO UPDATE SET
          mem_base_access_level = 'ORG_OWNER',
          mem_primary_grp_id = EXCLUDED.mem_primary_grp_id,
          mem_status = 'ACTIVE',
          mem_terminated_at = NULL,
          mem_updated_at = now()
        RETURNING mem_id
      `;

      const [marisolMem] = await tx`
        INSERT INTO public.organization_memberships (
          mem_id,
          mem_org_id,
          mem_usr_id,
          mem_base_access_level,
          mem_primary_grp_id,
          mem_is_dpo,
          mem_status,
          mem_idle_timeout_mins
        )
        VALUES (
          '99999999-9999-4999-8999-000000000312'::uuid,
          ${mOrgId}::uuid,
          ${marisolUsrId}::uuid,
          'EMPLOYEE',
          ${mGroupIdByCode.get("EMPLOYEE")}::uuid,
          false,
          'ACTIVE',
          30
        )
        ON CONFLICT (mem_org_id, mem_usr_id) DO UPDATE SET
          mem_base_access_level = 'EMPLOYEE',
          mem_primary_grp_id = EXCLUDED.mem_primary_grp_id,
          mem_status = 'ACTIVE',
          mem_terminated_at = NULL,
          mem_updated_at = now()
        RETURNING mem_id
      `;

      await tx`
        INSERT INTO public.membership_group_scopes (
          mgs_id,
          mgs_org_id,
          mgs_mem_id,
          mgs_grp_id,
          mgs_scope_type,
          mgs_ou_id,
          mgs_include_children,
          mgs_granted_by_mem_id
        )
        VALUES (
          '99999999-9999-4999-8999-000000000321'::uuid,
          ${mOrgId}::uuid,
          ${carlosMem.mem_id}::uuid,
          ${mGroupIdByCode.get("ORG_OWNER")}::uuid,
          'ALL',
          NULL,
          true,
          ${carlosMem.mem_id}::uuid
        )
        ON CONFLICT (mgs_id) DO NOTHING
      `;

      const [carlosEmp] = await tx`
        INSERT INTO public.employees (
          emp_id,
          emp_org_id,
          emp_mem_id,
          emp_ou_id,
          emp_reports_to_emp_id,
          emp_code,
          emp_legal_full_name,
          emp_job_title,
          emp_work_email,
          emp_jurisdiction,
          emp_work_timezone,
          emp_employment_type,
          emp_lifecycle_status,
          emp_is_attendance_tracked,
          emp_actual_start_date
        )
        VALUES (
          '99999999-9999-4999-8999-000000000331'::uuid,
          ${mOrgId}::uuid,
          ${carlosMem.mem_id}::uuid,
          ${mHqOu.ou_id}::uuid,
          NULL,
          'MCT-001',
          'Carlos Dy',
          'Managing Director',
          'carlos.dy@mactanpeak.example',
          'PH',
          'Asia/Manila',
          'REGULAR',
          'ACTIVE',
          false,
          '2026-06-01'
        )
        ON CONFLICT (emp_org_id, emp_code) DO UPDATE SET
          emp_lifecycle_status = 'ACTIVE',
          emp_separated_at = NULL,
          emp_updated_at = now()
        RETURNING emp_id
      `;

      await tx`
        INSERT INTO public.employees (
          emp_id,
          emp_org_id,
          emp_mem_id,
          emp_ou_id,
          emp_reports_to_emp_id,
          emp_code,
          emp_legal_full_name,
          emp_job_title,
          emp_work_email,
          emp_jurisdiction,
          emp_work_timezone,
          emp_employment_type,
          emp_lifecycle_status,
          emp_is_attendance_tracked,
          emp_actual_start_date
        )
        VALUES (
          '99999999-9999-4999-8999-000000000332'::uuid,
          ${mOrgId}::uuid,
          ${marisolMem.mem_id}::uuid,
          ${mHqOu.ou_id}::uuid,
          ${carlosEmp.emp_id}::uuid,
          'MCT-002',
          'Marisol Tan',
          'Operations Lead',
          'marisol.tan@mactanpeak.example',
          'PH',
          'Asia/Manila',
          'REGULAR',
          'ACTIVE',
          true,
          '2026-07-01'
        )
        ON CONFLICT (emp_org_id, emp_code) DO UPDATE SET
          emp_reports_to_emp_id = ${carlosEmp.emp_id}::uuid,
          emp_lifecycle_status = 'ACTIVE',
          emp_separated_at = NULL,
          emp_updated_at = now()
      `;

      // Non-PII DEAD_LETTER platform outbox job for /superadmin requeue testing
      await tx`
        INSERT INTO public.outbox_jobs (
          obx_id,
          obx_org_id,
          obx_job_type,
          obx_idempotency_key,
          obx_status,
          obx_payload_json,
          obx_attempt_count,
          obx_max_attempts,
          obx_last_error_code,
          obx_last_error_summary
        )
        VALUES (
          '99999999-9999-4999-8999-000000000401'::uuid,
          ${mOrgId}::uuid,
          'PILOT_EXPIRY_REMINDER_EMAIL',
          'obx-seed-mactan-001',
          'DEAD_LETTER',
          ${JSON.stringify({
            to: "carlos.dy@mactanpeak.example",
            subject: "Guided Pilot Renewal Reminder — Mactan Peak Support Corp.",
            text: "Your 30-day Guided Pilot window has an upcoming renewal checkpoint.",
            orgSlug: "mactanpeak",
            orgName: "Mactan Peak Support Corp.",
            provider: "OFFLINE_INVOICE",
            summary: "Non-PII pilot expiry reminder email queued for Mactan Peak Support Corp.",
          })}::jsonb,
          5,
          5,
          'SMTP_TRANSIENT_TIMEOUT',
          'Initial delivery exceeded retry ceiling prior to operator requeue.'
        )
        ON CONFLICT (obx_idempotency_key) DO NOTHING
      `;

      // Deterministic initial aud_is_superadmin = true audit logs (append-only safe)
      const saAuditSeedRows = [
        {
          audId: "99999999-9999-4999-8999-000000000501",
          orgId: mOrgId,
          action: "TENANT_GUIDED_PILOT_PROVISIONED",
          entityTable: "organizations",
          entityId: mOrgId,
          outcome: "ALLOWED",
          afterJson: {
            http_status: 200,
            org_slug: "mactanpeak",
            ent_status: "GUIDED_PILOT",
            ent_max_active_employees: 50,
            aud_r2_binary_accessed: false,
            reason: "Initial 30-day Guided Pilot seed for Mactan Peak Support Corp.",
            summary: "Provisioned 30-day Guided Pilot for Mactan Peak Support Corp. (mactanpeak, 50 seats).",
          },
        },
        {
          audId: "99999999-9999-4999-8999-000000000502",
          orgId: seedSummary.orgId,
          action: "TENANT_OFFLINE_INVOICE_ACTIVATED",
          entityTable: "organization_entitlements",
          entityId: seedSummary.orgId,
          outcome: "ALLOWED",
          afterJson: {
            http_status: 200,
            org_slug: "cebuwave",
            ent_status: "SUBSCRIBED_ACTIVE",
            ent_max_active_employees: 100,
            aud_r2_binary_accessed: false,
            reason: "Verified enterprise subscription seed for CebuWave Operations Inc.",
            summary: "Verified SUBSCRIBED_ACTIVE entitlements for CebuWave Operations Inc. (100 seats).",
          },
        },
      ];

      for (const row of saAuditSeedRows) {
        const digest = sha256Hex({
          audId: row.audId,
          orgId: row.orgId,
          action: row.action,
          entityId: row.entityId,
        });
        await tx`
          INSERT INTO public.audit_logs (
            aud_id,
            aud_org_id,
            aud_actor_usr_id,
            aud_actor_type,
            aud_is_superadmin,
            aud_action,
            aud_entity_table,
            aud_entity_id,
            aud_outcome,
            aud_after_json,
            aud_payload_sha256
          )
          VALUES (
            ${row.audId}::uuid,
            ${row.orgId}::uuid,
            ${superadminUsrId}::uuid,
            'HUMAN',
            true,
            ${row.action},
            ${row.entityTable},
            ${row.entityId},
            ${row.outcome},
            ${JSON.stringify(row.afterJson)}::jsonb,
            ${digest}
          )
          ON CONFLICT (aud_id) DO NOTHING
        `;
      }

      return {
        orgId: mOrgId,
        soleOwnerEmail: "carlos.dy@mactanpeak.example",
      };
    });

    // 4. Optional idempotent live R2 binary seeding for CLEAN seeded 201 documents
    // (never uploads the quarantined INFECTED row; always syncs doc_file_bytes & doc_sha256_hash)
    const s3Endpoint = process.env.S3_ENDPOINT?.trim() ?? "";
    const s3Region = process.env.S3_REGION?.trim() || "auto";
    const s3Bucket = process.env.S3_BUCKET?.trim() ?? "";
    const s3AccessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() ?? "";
    const s3SecretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() ?? "";
    const s3ForcePathStyle =
      (process.env.S3_FORCE_PATH_STYLE ?? "false").trim().toLowerCase() ===
      "true";

    let r2SeedSummary = "skipped (S3_* not configured)";

    if (
      s3Endpoint &&
      s3Bucket &&
      s3AccessKeyId &&
      s3SecretAccessKey &&
      !s3SecretAccessKey.startsWith("change_me_")
    ) {
      const s3Client = new S3Client({
        endpoint: s3Endpoint,
        region: s3Region,
        forcePathStyle: s3ForcePathStyle,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        credentials: {
          accessKeyId: s3AccessKeyId,
          secretAccessKey: s3SecretAccessKey,
        },
      });

      let uploadedCount = 0;
      let existingCount = 0;

      try {
        for (const item of seedSummary.cleanStorageSeedDocs) {
          let needsUpload = true;
          try {
            const headRes = await s3Client.send(
              new HeadObjectCommand({
                Bucket: s3Bucket,
                Key: item.storageKey,
              })
            );
            if (Number(headRes.ContentLength ?? -1) === item.byteLength) {
              needsUpload = false;
              existingCount += 1;
            }
          } catch {
            needsUpload = true;
          }

          if (needsUpload) {
            await s3Client.send(
              new PutObjectCommand({
                Bucket: s3Bucket,
                Key: item.storageKey,
                Body: item.buffer,
                ContentType: item.mimeType,
                CacheControl: "no-store",
              })
            );
            uploadedCount += 1;
          }
        }

        // Synchronize doc_file_bytes + doc_sha256_hash even when HeadObjectCommand hit an existing object
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
          await tx`SELECT set_config('app.organization_id', ${seedSummary.orgId}, true)`;

          for (const item of seedSummary.cleanStorageSeedDocs) {
            await tx`
              UPDATE public.employee_documents
              SET
                doc_file_bytes = ${item.byteLength},
                doc_sha256_hash = ${item.sha256},
                doc_updated_at = now()
              WHERE doc_org_id = ${seedSummary.orgId}::uuid
                AND doc_id = ${item.id}::uuid
                AND doc_av_scan_status = 'CLEAN'
                AND doc_status <> 'DISPOSED'
                AND doc_storage_object_key = ${item.storageKey}
            `;
          }
        });

        r2SeedSummary = `${seedSummary.cleanStorageSeedDocs.length} CLEAN sample binaries synced in bucket=${s3Bucket} (${uploadedCount} uploaded, ${existingCount} existing; INFECTED skipped)`;
      } catch (r2Err) {
        throw new Error(
          `R2 sample binary seed failed for bucket=${s3Bucket}: ${redactStorageError(r2Err?.message ?? r2Err)}`
        );
      } finally {
        s3Client.destroy();
      }
    }

    process.stdout.write("\nDev role seed PASSED (idempotent):\n");
    process.stdout.write(
      `  Organization : CebuWave Operations Inc. (slug: cebuwave, org_id: ${seedSummary.orgId})\n`
    );
    process.stdout.write(
      `  Pilot Tenant : Mactan Peak Support Corp. (slug: mactanpeak, org_id: ${mactanSummary.orgId}, sole ORG_OWNER: ${mactanSummary.soleOwnerEmail}, verified mactanpeak.example)\n`
    );
    process.stdout.write(
      `  Structure    : ${seedSummary.orgUnitCount} org_units (/hq/, /hq/operations/, /hq/finance/) · ${seedSummary.groupCount} built-in permission_groups (100/80/70/50/20)\n`
    );
    process.stdout.write(
      `  Live Data    : ${seedSummary.employeeCount} employees · shift_policies · shift_schedules · attendance_logs · break_logs · probation_templates/plans/evaluations · security_incidents · outbox_jobs · audit_logs\n`
    );
    process.stdout.write(`  Vault R2     : ${r2SeedSummary}\n`);
    process.stdout.write(
      `  Dev Passphrase (all 7 accounts): "${DEV_PASSPHRASE}" (23 chars)\n\n`
    );

    const header =
      "Role".padEnd(30) +
      "Email".padEnd(40) +
      "MFA".padEnd(6) +
      "Home".padEnd(14) +
      "Base32 TOTP Setup Key (Authenticator App)";
    process.stdout.write(`${header}\n${"-".repeat(134)}\n`);

    for (const acc of SEED_ACCOUNTS) {
      const base32Key = acc.totpRawAscii
        ? encodeUtf8ToBase32(acc.totpRawAscii)
        : "— (single-factor)";
      const line =
        acc.roleLabel.padEnd(30) +
        acc.email.padEnd(40) +
        (acc.aal2Enrolled ? "AAL2" : "AAL1").padEnd(6) +
        acc.homeRoute.padEnd(14) +
        base32Key;
      process.stdout.write(`${line}\n`);
    }

    process.stdout.write(
      "\nTip: Generate a live 6-digit TOTP code for any AAL2 test account via:\n" +
        "  pnpm db:dev-totp elena.reyes@cebuwave.example\n"
    );
  } catch (err) {
    process.stderr.write(
      `Dev role seed FAILED: ${redactConnectionStrings(err?.message ?? err)}\n`
    );
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

await main();
