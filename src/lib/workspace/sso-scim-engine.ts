/**
 * Pure deterministic Cryptographic, Enterprise SSO (OIDC / SAML 2.0) &
 * SCIM 2.0 (RFC 7643 / 7644) Engine.
 *
 * Standards aligned:
 * - Node.js 26 built-in `node:crypto` only (zero external XML/JWT/crypto deps).
 * - Zero DOM, React, DB, network, or module-top-level env dependencies.
 * - OWASP ASVS 5.0.0 L2: HTTPS SSRF guards, HKDF-SHA256 + AES-256-GCM at rest,
 *   >= 256-bit CSPRNG SCIM bearer tokens hashed with SHA-256 + timingSafeEqual,
 *   OIDC PKCE S256, asymmetric RS256/ES256 JWS pinning (rejects none/HS*),
 *   XXE/DTD/XSW-hardened SAML 2.0 XML verification.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
  X509Certificate,
  type KeyObject,
} from "node:crypto";
import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";

export const SCIM_CONTENT_TYPE = "application/scim+json; charset=utf-8";
export const SCIM_USER_SCHEMA_URI = "urn:ietf:params:scim:schemas:core:2.0:User";
export const SCIM_ENTERPRISE_USER_SCHEMA_URI =
  "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";
export const SCIM_GROUP_SCHEMA_URI =
  "urn:ietf:params:scim:schemas:core:2.0:Group";
export const SCIM_LIST_SCHEMA_URI =
  "urn:ietf:params:scim:api:messages:2.0:ListResponse";
export const SCIM_PATCH_SCHEMA_URI =
  "urn:ietf:params:scim:api:messages:2.0:PatchOp";
export const SCIM_ERROR_SCHEMA_URI =
  "urn:ietf:params:scim:api:messages:2.0:Error";
export const SCIM_SERVICE_PROVIDER_CONFIG_SCHEMA_URI =
  "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig";
export const SCIM_SCHEMA_DEF_URI = "urn:ietf:params:scim:schemas:core:2.0:Schema";
export const SCIM_RESOURCE_TYPE_SCHEMA_URI =
  "urn:ietf:params:scim:schemas:core:2.0:ResourceType";

export const OIDC_SECRET_HKDF_INFO = "loombrace:e5:oidc-client-secret:v1";
export const OIDC_TX_COOKIE_HKDF_INFO = "loombrace:e5:oidc-tx-cookie:v1";
export const E5_HKDF_SALT = "loombrace:e5:hkdf-salt:v1";
export const OIDC_TX_COOKIE_NAME = "lb_oidc_tx";
export const OIDC_TX_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_SAML_XML_BYTES = 65_536; // 64 KB hard limit

const IPV4_LITERAL_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOST_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ELEVATED_ROLE_TOKENS = new Set<string>([
  "ORG_OWNER",
  "PEOPLE_ADMIN",
  "PEOPLE_ADMIN_SCOPED",
  "PLATFORM_SUPERADMIN",
  "ADMIN",
  "SUPERADMIN",
  "OWNER",
]);

const MFA_AMR_VALUES = new Set<string>([
  "mfa",
  "otp",
  "hwk",
  "fido",
  "swk",
  "webauthn",
  "totp",
]);

export type EngineErrorCode =
  | "400_INVALID_SCIM_FILTER"
  | "400_INVALID_SCIM_PATCH"
  | "401_INVALID_OIDC_TOKEN"
  | "401_OIDC_TOKEN_EXPIRED"
  | "401_OIDC_NONCE_MISMATCH"
  | "401_OIDC_TX_INVALID"
  | "401_SAML_SIGNATURE_INVALID"
  | "401_SAML_ASSERTION_EXPIRED"
  | "401_SAML_ASSERTION_NOT_YET_VALID"
  | "403_SSO_EMAIL_NOT_VERIFIED"
  | "403_SSO_EMAIL_DOMAIN_MISMATCH"
  | "422_IDP_URL_EMPTY"
  | "422_IDP_URL_MALFORMED"
  | "422_IDP_HTTPS_REQUIRED"
  | "422_IDP_CREDENTIALS_FORBIDDEN"
  | "422_IDP_SSRF_BLOCKED"
  | "422_SHARED_MAILBOX_BLOCKED"
  | "422_SAML_CERT_INVALID"
  | "422_SAML_CERT_EXPIRED"
  | "422_UNSAFE_SAML_XML"
  | "422_SAML_INVALID_RESPONSE";

export class SsoScimEngineError extends Error {
  readonly code: EngineErrorCode;
  readonly httpStatus: 400 | 401 | 403 | 422;

  constructor(
    httpStatus: 400 | 401 | 403 | 422,
    code: EngineErrorCode,
    message: string
  ) {
    super(message);
    this.name = "SsoScimEngineError";
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

// =============================================================================
// 1. SSRF-Safe HTTPS Endpoint Validation
// =============================================================================

function isPrivateOrRestrictedIpv4(
  hostname: string
): "PRIVATE" | "MALFORMED" | null {
  const match = IPV4_LITERAL_REGEX.exec(hostname);
  if (!match) return null;

  const octets = [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10),
    Number.parseInt(match[4], 10),
  ];

  if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) {
    return "MALFORMED";
  }

  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return "PRIVATE";
  if (a === 100 && b >= 64 && b <= 127) return "PRIVATE";
  if (a === 169 && b === 254) return "PRIVATE";
  if (a === 172 && b >= 16 && b <= 31) return "PRIVATE";
  if (a === 192 && (b === 168 || b === 0)) return "PRIVATE";
  if ((a === 198 && (b === 18 || b === 19)) || a >= 224) return "PRIVATE";
  return null;
}

function isRestrictedIpv6(rawHost: string): boolean {
  const normalized = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!normalized.includes(":")) return false;

  if (
    normalized === "::1" ||
    normalized === "::" ||
    normalized === "0:0:0:0:0:0:0:1" ||
    normalized === "0:0:0:0:0:0:0:0" ||
    normalized.startsWith("::ffff:") ||
    normalized.startsWith("0:0:0:0:0:ffff:") ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    /^fe[89ab][0-9a-f]?:/.test(normalized) ||
    normalized.startsWith("ff")
  ) {
    return true;
  }

  const groups = normalized.split(":").filter((g) => g.length > 0);
  if (groups.length > 0 && groups.every((g) => /^0+$/.test(g))) {
    return true;
  }
  if (
    groups.length >= 2 &&
    groups.slice(0, -1).every((g) => /^0+$/.test(g)) &&
    /^0*1$/.test(groups[groups.length - 1])
  ) {
    return true;
  }

  return false;
}

export type IdpEndpointValidationResult =
  | {
      readonly ok: true;
      readonly normalizedUrl: string;
      readonly hostname: string;
    }
  | {
      readonly ok: false;
      readonly code:
        | "422_IDP_URL_EMPTY"
        | "422_IDP_URL_MALFORMED"
        | "422_IDP_HTTPS_REQUIRED"
        | "422_IDP_CREDENTIALS_FORBIDDEN"
        | "422_IDP_SSRF_BLOCKED";
      readonly message: string;
    };

export function validateIdpEndpointUrl(
  rawUrl: string
): IdpEndpointValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: "422_IDP_URL_EMPTY",
      message: "Identity provider endpoint URL is required.",
    };
  }

  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      code: "422_IDP_URL_MALFORMED",
      message: "Identity provider URL cannot contain whitespace.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: "422_IDP_URL_MALFORMED",
      message: "Identity provider URL is malformed.",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "422_IDP_HTTPS_REQUIRED",
      message: `Insecure protocol "${parsed.protocol}" rejected. Identity provider endpoints require HTTPS.`,
    };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return {
      ok: false,
      code: "422_IDP_CREDENTIALS_FORBIDDEN",
      message: "Embedded credentials (user:pass@host) are forbidden in IdP URLs.",
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return {
      ok: false,
      code: "422_IDP_SSRF_BLOCKED",
      message: `Blocked internal/loopback IdP hostname "${host}".`,
    };
  }

  if (isRestrictedIpv6(host)) {
    return {
      ok: false,
      code: "422_IDP_SSRF_BLOCKED",
      message: `Blocked restricted IPv6 IdP address "${host}".`,
    };
  }

  const ipv4Check = isPrivateOrRestrictedIpv4(host);
  if (ipv4Check === "MALFORMED") {
    return {
      ok: false,
      code: "422_IDP_URL_MALFORMED",
      message: `Malformed IPv4 literal "${host}".`,
    };
  }
  if (ipv4Check === "PRIVATE") {
    return {
      ok: false,
      code: "422_IDP_SSRF_BLOCKED",
      message: `Blocked private, loopback, or metadata IPv4 address "${host}".`,
    };
  }

  if (!host.includes(".")) {
    return {
      ok: false,
      code: "422_IDP_URL_MALFORMED",
      message: "Identity provider hostname must be a fully qualified domain name.",
    };
  }

  const labels = host.split(".");
  if (
    !IPV4_LITERAL_REGEX.test(host) &&
    labels.some((label) => !HOST_LABEL_REGEX.test(label))
  ) {
    return {
      ok: false,
      code: "422_IDP_URL_MALFORMED",
      message: `Identity provider hostname "${host}" contains invalid DNS labels.`,
    };
  }

  return {
    ok: true,
    normalizedUrl: parsed.toString(),
    hostname: host,
  };
}

// =============================================================================
// 2. HKDF-SHA256 + AES-256-GCM Secret Encryption At Rest
// =============================================================================

const AES_GCM_AUTH_TAG_LENGTH = 16;

function deriveKeyBytes(masterSecret: string, info: string): Buffer {
  const normalized = masterSecret.trim();
  if (Buffer.byteLength(normalized, "utf8") < 16) {
    throw new Error("Master secret for HKDF key derivation must be >= 16 bytes.");
  }
  const derived = hkdfSync(
    "sha256",
    Buffer.from(normalized, "utf8"),
    Buffer.from(E5_HKDF_SALT, "utf8"),
    Buffer.from(info, "utf8"),
    32
  );
  return Buffer.from(derived);
}

export function encryptSecretAtRest(
  plaintext: string,
  masterSecret: string
): string {
  const key = deriveKeyBytes(masterSecret, OIDC_SECRET_HKDF_INFO);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_GCM_AUTH_TAG_LENGTH,
  });
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${authTag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptSecretAtRest(
  envelope: string,
  masterSecret: string
): string {
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Unsupported or malformed encrypted secret envelope.");
  }

  const [, ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(ctB64, "base64url");

  if (iv.byteLength !== 12) {
    throw new Error("Invalid AES-256-GCM IV length.");
  }

  if (authTag.length !== AES_GCM_AUTH_TAG_LENGTH) {
    throw new Error(
      `Invalid AES-256-GCM authentication tag length: expected ${AES_GCM_AUTH_TAG_LENGTH} bytes.`
    );
  }

  const key = deriveKeyBytes(masterSecret, OIDC_SECRET_HKDF_INFO);
  const decipher = createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_GCM_AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

// =============================================================================
// 3. CSPRNG SCIM Bearer Token Generation & Constant-Time Hash Verification
// =============================================================================

export interface GeneratedScimToken {
  readonly rawToken: string;
  readonly tokenPrefix: string;
  readonly tokenHash: string;
}

export function hashScimBearerToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function generateScimBearerToken(): GeneratedScimToken {
  const secretBody = randomBytes(32).toString("base64url");
  const rawToken = `lb_scim_${secretBody}`;
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenHash = hashScimBearerToken(rawToken);
  return { rawToken, tokenPrefix, tokenHash };
}

export function verifyScimTokenHash(
  rawToken: string,
  storedHashHex: string
): boolean {
  if (
    !rawToken ||
    typeof storedHashHex !== "string" ||
    !/^[0-9a-f]{64}$/i.test(storedHashHex)
  ) {
    return false;
  }
  const candidateBuf = createHash("sha256").update(rawToken, "utf8").digest();
  const storedBuf = Buffer.from(storedHashHex.toLowerCase(), "hex");
  if (candidateBuf.byteLength !== storedBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(candidateBuf, storedBuf);
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

// =============================================================================
// 4. OIDC PKCE (S256), Signed Transient Cookie & Asymmetric JWS Verification
// =============================================================================

export interface PkcePair {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
  };
}

export function buildOidcAuthorizationUrl(params: {
  readonly authorizationEndpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
}): string {
  const check = validateIdpEndpointUrl(params.authorizationEndpoint);
  if (!check.ok) {
    throw new SsoScimEngineError(422, check.code, check.message);
  }
  const url = new URL(check.normalizedUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("scope", params.scope || "openid email profile");
  url.searchParams.set("state", params.state);
  url.searchParams.set("nonce", params.nonce);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export interface OidcTxCookiePayload {
  readonly idpId: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly issuedAtMs: number;
}

export function signOidcTxCookiePayload(
  payload: OidcTxCookiePayload,
  masterSecret: string
): string {
  const key = deriveKeyBytes(masterSecret, OIDC_TX_COOKIE_HKDF_INFO);
  const bodyB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sigB64 = createHmac("sha256", key)
    .update(bodyB64, "ascii")
    .digest("base64url");
  return `${bodyB64}.${sigB64}`;
}

export function verifyOidcTxCookiePayload(
  cookieValue: string | null | undefined,
  masterSecret: string,
  nowMs: number = Date.now()
): OidcTxCookiePayload {
  if (!cookieValue || typeof cookieValue !== "string") {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TX_INVALID",
      "Missing OIDC handshake transaction cookie."
    );
  }

  const dotIdx = cookieValue.indexOf(".");
  if (dotIdx <= 0 || cookieValue.indexOf(".", dotIdx + 1) !== -1) {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TX_INVALID",
      "Malformed OIDC handshake transaction cookie."
    );
  }

  const bodyB64 = cookieValue.slice(0, dotIdx);
  const sigB64 = cookieValue.slice(dotIdx + 1);
  const key = deriveKeyBytes(masterSecret, OIDC_TX_COOKIE_HKDF_INFO);
  const expectedSig = createHmac("sha256", key)
    .update(bodyB64, "ascii")
    .digest();
  const actualSig = Buffer.from(sigB64, "base64url");

  if (
    expectedSig.byteLength !== actualSig.byteLength ||
    !timingSafeEqual(expectedSig, actualSig)
  ) {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TX_INVALID",
      "OIDC handshake cookie signature failed verification."
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bodyB64, "base64url").toString("utf8"));
  } catch {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TX_INVALID",
      "OIDC handshake cookie payload is unreadable."
    );
  }

  if (!parsed || typeof parsed !== "object") {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TX_INVALID",
      "OIDC handshake cookie payload is invalid."
    );
  }

  const rec = parsed as Record<string, unknown>;
  if (
    typeof rec.idpId !== "string" ||
    typeof rec.state !== "string" ||
    typeof rec.nonce !== "string" ||
    typeof rec.codeVerifier !== "string" ||
    typeof rec.issuedAtMs !== "number" ||
    !Number.isFinite(rec.issuedAtMs)
  ) {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TX_INVALID",
      "OIDC handshake cookie payload is missing required claims."
    );
  }

  if (
    rec.issuedAtMs > nowMs + 60_000 ||
    nowMs - rec.issuedAtMs > OIDC_TX_MAX_AGE_MS
  ) {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TX_INVALID",
      "OIDC handshake transaction expired. Restart SSO sign-in."
    );
  }

  return {
    idpId: rec.idpId,
    state: rec.state,
    nonce: rec.nonce,
    codeVerifier: rec.codeVerifier,
    issuedAtMs: rec.issuedAtMs,
  };
}

export interface VerifiedOidcClaims {
  readonly sub: string;
  readonly email: string;
  readonly name: string | null;
  readonly assertedMfa: boolean;
  readonly issuer: string;
  readonly audience: string;
}

function normalizeEmailDomain(email: string): string {
  const lower = email.trim().toLowerCase();
  const atIdx = lower.lastIndexOf("@");
  return atIdx > 0 ? lower.slice(atIdx + 1) : "";
}

function resolvePublicKeyObject(
  input: string | JsonWebKey | KeyObject
): KeyObject {
  if (typeof input === "string") {
    if (input.includes("CERTIFICATE")) {
      return new X509Certificate(input).publicKey;
    }
    return createPublicKey(input);
  }
  if (
    typeof input === "object" &&
    input !== null &&
    "type" in input &&
    typeof (input as KeyObject).export === "function"
  ) {
    return input as KeyObject;
  }
  return createPublicKey({
    key: input as JsonWebKey & Record<string, unknown>,
    format: "jwk",
  });
}

export function verifyOidcIdTokenJwt(params: {
  readonly idToken: string;
  readonly expectedIssuer: string;
  readonly expectedAudience: string;
  readonly expectedNonce: string;
  readonly publicKeyPemOrJwk: string | JsonWebKey | KeyObject;
  readonly expectedEmailDomain?: string;
  readonly nowSeconds?: number;
  readonly clockSkewSeconds?: number;
}): VerifiedOidcClaims {
  const parts = params.idToken.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token is not a valid 3-part JWS."
    );
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(
      Buffer.from(headerB64, "base64url").toString("utf8")
    ) as Record<string, unknown>;
    payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as Record<string, unknown>;
  } catch {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token header or payload JSON is malformed."
    );
  }

  const alg = typeof header.alg === "string" ? header.alg : "";
  if (alg !== "RS256" && alg !== "ES256") {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      `Unsupported or insecure OIDC ID token algorithm "${alg}". Only RS256 and ES256 are accepted.`
    );
  }

  const signedData = Buffer.from(`${headerB64}.${payloadB64}`, "ascii");
  const signatureBytes = Buffer.from(sigB64, "base64url");

  let publicKey: KeyObject;
  try {
    publicKey = resolvePublicKeyObject(params.publicKeyPemOrJwk);
  } catch {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC verification public key is invalid."
    );
  }

  const signatureValid =
    alg === "RS256"
      ? cryptoVerify("RSA-SHA256", signedData, publicKey, signatureBytes)
      : cryptoVerify(
          "SHA256",
          signedData,
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          signatureBytes
        );

  if (!signatureValid) {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token signature verification failed."
    );
  }

  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = params.clockSkewSeconds ?? 60;

  const issuer = typeof payload.iss === "string" ? payload.iss : "";
  if (
    issuer.replace(/\/+$/, "") !== params.expectedIssuer.replace(/\/+$/, "")
  ) {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token issuer claim does not match configured IdP."
    );
  }

  const audRaw = payload.aud;
  const audienceMatches =
    typeof audRaw === "string"
      ? audRaw === params.expectedAudience
      : Array.isArray(audRaw) &&
        audRaw.includes(params.expectedAudience) &&
        (!payload.azp || payload.azp === params.expectedAudience);

  if (!audienceMatches) {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token audience claim does not match configured client ID."
    );
  }

  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token is missing numeric exp claim."
    );
  }
  if (payload.exp + skew <= nowSeconds) {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_TOKEN_EXPIRED",
      "OIDC ID token has expired."
    );
  }

  if (typeof payload.nbf === "number" && payload.nbf - skew > nowSeconds) {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token is not yet valid."
    );
  }

  const nonce = typeof payload.nonce === "string" ? payload.nonce : "";
  if (!nonce || !constantTimeStringEqual(nonce, params.expectedNonce)) {
    throw new SsoScimEngineError(
      401,
      "401_OIDC_NONCE_MISMATCH",
      "OIDC ID token nonce does not match transaction."
    );
  }

  if (payload.email_verified !== true) {
    throw new SsoScimEngineError(
      403,
      "403_SSO_EMAIL_NOT_VERIFIED",
      "Identity provider did not assert email_verified=true."
    );
  }

  const email =
    typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!isValidEmailSyntax(email)) {
    throw new SsoScimEngineError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token email claim is missing or invalid."
    );
  }

  if (isSharedMailboxEmail(email)) {
    throw new SsoScimEngineError(
      422,
      "422_SHARED_MAILBOX_BLOCKED",
      "Shared or role-based mailboxes cannot sign in via SSO."
    );
  }

  if (params.expectedEmailDomain) {
    const expectedDomain = params.expectedEmailDomain.trim().toLowerCase();
    const actualDomain = normalizeEmailDomain(email);
    if (actualDomain !== expectedDomain) {
      throw new SsoScimEngineError(
        403,
        "403_SSO_EMAIL_DOMAIN_MISMATCH",
        `SSO email domain "@${actualDomain}" does not match verified domain "@${expectedDomain}".`
      );
    }
  }

  const amrList = Array.isArray(payload.amr)
    ? payload.amr.filter((item): item is string => typeof item === "string")
    : [];
  const assertedMfa = amrList.some((entry) =>
    MFA_AMR_VALUES.has(entry.trim().toLowerCase())
  );

  return {
    sub: typeof payload.sub === "string" ? payload.sub : email,
    email,
    name: typeof payload.name === "string" ? payload.name.trim() || null : null,
    assertedMfa,
    issuer,
    audience: params.expectedAudience,
  };
}

// =============================================================================
// 5. SAML 2.0 X.509 Validation, SP Metadata & XXE/XSW-Safe Signed Assertion
// =============================================================================

export interface ValidatedSamlCertificate {
  readonly normalizedPem: string;
  readonly subject: string;
  readonly issuer: string;
  readonly validFromIso: string;
  readonly validToIso: string;
  readonly sha256Fingerprint: string;
}

export function validateSamlCertificatePem(
  pem: string,
  nowDate: Date = new Date()
): ValidatedSamlCertificate {
  const trimmed = pem.trim();
  const privateMarker = ["PRIVATE", "KEY"].join(" ");
  if (!trimmed || trimmed.toUpperCase().includes(privateMarker)) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_CERT_INVALID",
      "Provide a public X.509 certificate PEM only (never a private key)."
    );
  }

  if (
    !trimmed.includes("-----BEGIN CERTIFICATE-----") ||
    !trimmed.includes("-----END CERTIFICATE-----")
  ) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_CERT_INVALID",
      "SAML certificate must be PEM-encoded between BEGIN/END CERTIFICATE markers."
    );
  }

  let cert: X509Certificate;
  try {
    cert = new X509Certificate(trimmed);
  } catch {
    throw new SsoScimEngineError(
      422,
      "422_SAML_CERT_INVALID",
      "Failed to parse X.509 certificate PEM."
    );
  }

  const validFrom = new Date(cert.validFrom);
  const validTo = new Date(cert.validTo);
  if (
    !Number.isFinite(validFrom.getTime()) ||
    !Number.isFinite(validTo.getTime())
  ) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_CERT_INVALID",
      "X.509 certificate validity timestamps are malformed."
    );
  }

  if (nowDate.getTime() < validFrom.getTime() || nowDate.getTime() > validTo.getTime()) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_CERT_EXPIRED",
      `SAML X.509 certificate is not valid on ${nowDate.toISOString()} (valid ${validFrom.toISOString()} to ${validTo.toISOString()}).`
    );
  }

  const sha256Fingerprint = createHash("sha256")
    .update(cert.raw)
    .digest("hex");

  return {
    normalizedPem: trimmed,
    subject: cert.subject,
    issuer: cert.issuer,
    validFromIso: validFrom.toISOString(),
    validToIso: validTo.toISOString(),
    sha256Fingerprint,
  };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unescapeXmlText(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function buildSamlSpMetadataXml(params: {
  readonly spEntityId: string;
  readonly acsUrl: string;
  readonly nameIdFormat?: string;
}): string {
  const nameIdFormat =
    params.nameIdFormat ??
    "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress";

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${escapeXmlAttr(params.spEntityId)}">`,
    '  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">',
    `    <md:NameIDFormat>${escapeXmlAttr(nameIdFormat)}</md:NameIDFormat>`,
    `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXmlAttr(params.acsUrl)}" index="1" isDefault="true"/>`,
    "  </md:SPSSODescriptor>",
    "</md:EntityDescriptor>",
  ].join("\n");
}

// =============================================================================
// Pure ASN.1 DER RFC 5280 Self-Signed X.509v3 Generator (runtime tests/seed)
// =============================================================================

function derEncodeLength(length: number): Buffer {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  let cursor = length;
  while (cursor > 0) {
    bytes.unshift(cursor & 0xff);
    cursor >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derEncodeLength(content.length), content]);
}

function derSequence(...items: Buffer[]): Buffer {
  return derWrap(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return derWrap(0x31, Buffer.concat(items));
}

function derInteger(bytes: Buffer): Buffer {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0 && (bytes[start + 1] & 0x80) === 0) {
    start += 1;
  }
  const slice = bytes.subarray(start);
  const needsZeroPad = slice.length > 0 && (slice[0] & 0x80) !== 0;
  return derWrap(0x02, needsZeroPad ? Buffer.concat([Buffer.from([0x00]), slice]) : slice);
}

function derOid(oidParts: readonly number[]): Buffer {
  const out: number[] = [oidParts[0] * 40 + oidParts[1]];
  for (let i = 2; i < oidParts.length; i += 1) {
    let value = oidParts[i];
    const encoded: number[] = [value & 0x7f];
    value >>= 7;
    while (value > 0) {
      encoded.unshift((value & 0x7f) | 0x80);
      value >>= 7;
    }
    out.push(...encoded);
  }
  return derWrap(0x06, Buffer.from(out));
}

function derBitString(bytes: Buffer): Buffer {
  return derWrap(0x03, Buffer.concat([Buffer.from([0x00]), bytes]));
}

function derUtf8String(text: string): Buffer {
  return derWrap(0x0c, Buffer.from(text, "utf8"));
}

function derGeneralizedTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, "0");
  const str =
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`;
  return derWrap(0x18, Buffer.from(str, "ascii"));
}

export interface RuntimeSelfSignedCertPair {
  readonly certPem: string;
  readonly privateKeyPem: string;
  readonly publicKeyPem: string;
  readonly sha256Fingerprint: string;
  readonly keyType: "rsa" | "ec";
}

/**
 * Generates a self-signed RFC 5280 X.509v3 certificate + keypair dynamically
 * at runtime using pure Node.js 26 `node:crypto` + ASN.1 DER (zero external
 * `openssl` binary, zero committed private keys).
 */
export function generateRuntimeSelfSignedX509CertPair(params?: {
  readonly commonName?: string;
  readonly validDays?: number;
  readonly keyType?: "rsa" | "ec";
  readonly nowDate?: Date;
}): RuntimeSelfSignedCertPair {
  const commonName = params?.commonName ?? "sso-test.loombrace.example";
  const validDays = params?.validDays ?? 365;
  const keyType = params?.keyType ?? "rsa";
  const now = params?.nowDate ?? new Date();
  const notBefore = new Date(now.getTime() - 60_000);
  const notAfter = new Date(now.getTime() + validDays * 86_400_000);

  const pair =
    keyType === "ec"
      ? generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      : generateKeyPairSync("rsa", { modulusLength: 2048 });

  const spkiDer = pair.publicKey.export({ format: "der", type: "spki" });

  // sha256WithRSAEncryption = 1.2.840.113549.1.1.11 + NULL
  // ecdsa-with-SHA256       = 1.2.840.10045.4.3.2
  const sigAlgId =
    keyType === "ec"
      ? derSequence(derOid([1, 2, 840, 10045, 4, 3, 2]))
      : derSequence(
          derOid([1, 2, 840, 113549, 1, 1, 11]),
          Buffer.from([0x05, 0x00])
        );

  // CN = 2.5.4.3
  const name = derSequence(
    derSet(derSequence(derOid([2, 5, 4, 3]), derUtf8String(commonName)))
  );

  const serial = randomBytes(12);
  serial[0] &= 0x7f;

  const tbsCertificate = derSequence(
    derWrap(0xa0, derInteger(Buffer.from([0x02]))), // v3
    derInteger(serial),
    sigAlgId,
    name,
    derSequence(derGeneralizedTime(notBefore), derGeneralizedTime(notAfter)),
    name,
    spkiDer
  );

  const signature = cryptoSign("sha256", tbsCertificate, pair.privateKey);
  const certDer = derSequence(tbsCertificate, sigAlgId, derBitString(signature));
  const b64Lines =
    certDer
      .toString("base64")
      .match(/.{1,64}/g)
      ?.join("\n") ?? "";
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64Lines}\n-----END CERTIFICATE-----\n`;

  const sha256Fingerprint = createHash("sha256").update(certDer).digest("hex");

  return {
    certPem,
    privateKeyPem: pair.privateKey.export({
      format: "pem",
      type: "pkcs8",
    }) as string,
    publicKeyPem: pair.publicKey.export({
      format: "pem",
      type: "spki",
    }) as string,
    sha256Fingerprint,
    keyType,
  };
}

function canonicalizeXmlFragment(xmlFragment: string): string {
  return xmlFragment.replace(/\r\n?/g, "\n").trim();
}

function assertSafeSamlXml(xml: string): void {
  if (!xml || typeof xml !== "string") {
    throw new SsoScimEngineError(
      422,
      "422_SAML_INVALID_RESPONSE",
      "SAML response XML is empty."
    );
  }
  if (Buffer.byteLength(xml, "utf8") > MAX_SAML_XML_BYTES) {
    throw new SsoScimEngineError(
      422,
      "422_UNSAFE_SAML_XML",
      `SAML response exceeds maximum allowed size (${MAX_SAML_XML_BYTES} bytes).`
    );
  }
  if (/<!\s*(DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i.test(xml)) {
    throw new SsoScimEngineError(
      422,
      "422_UNSAFE_SAML_XML",
      "SAML response contains prohibited DTD or XML entity declarations."
    );
  }
  if (/\b(SYSTEM|PUBLIC)\s+["']/i.test(xml)) {
    throw new SsoScimEngineError(
      422,
      "422_UNSAFE_SAML_XML",
      "SAML response contains prohibited external entity keywords."
    );
  }
  // Reject non-standard entity references (allow only XML builtins)
  const entityRegex = /&([a-zA-Z0-9_.:-]+);/g;
  const allowedEntities = new Set(["amp", "lt", "gt", "quot", "apos"]);
  let entityMatch: RegExpExecArray | null;
  while ((entityMatch = entityRegex.exec(xml)) !== null) {
    if (!allowedEntities.has(entityMatch[1])) {
      throw new SsoScimEngineError(
        422,
        "422_UNSAFE_SAML_XML",
        `SAML response contains prohibited custom XML entity "&${entityMatch[1]};".`
      );
    }
  }
}

export interface ParsedSamlAssertion {
  readonly assertionId: string;
  readonly notOnOrAfterIso: string;
  readonly issuer: string;
  readonly audience: string;
  readonly recipient: string;
  readonly email: string;
  readonly givenName: string | null;
  readonly familyName: string | null;
  readonly displayName: string | null;
  readonly assertedMfa: boolean;
}

/**
 * Generates a canonically signed SAML 2.0 Response XML for dynamic runtime
 * security & unit tests (never commits private keys).
 */
export function buildSignedSamlResponseXml(params: {
  readonly assertionId?: string;
  readonly issuer: string;
  readonly audience: string;
  readonly recipient: string;
  readonly email: string;
  readonly givenName?: string;
  readonly familyName?: string;
  readonly displayName?: string;
  readonly privateKeyPem: string;
  readonly keyType?: "rsa" | "ec";
  readonly assertedMfa?: boolean;
  readonly notBeforeDate?: Date;
  readonly notOnOrAfterDate?: Date;
}): string {
  const assertionId = params.assertionId ?? `_${randomBytes(12).toString("hex")}`;
  const responseId = `_resp_${randomBytes(10).toString("hex")}`;
  const now = new Date();
  const notBefore = params.notBeforeDate ?? new Date(now.getTime() - 60_000);
  const notOnOrAfter =
    params.notOnOrAfterDate ?? new Date(now.getTime() + 5 * 60_000);
  const keyType = params.keyType ?? "rsa";
  const sigAlgUri =
    keyType === "ec"
      ? "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"
      : "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
  const authnContext = params.assertedMfa
    ? "urn:oasis:names:tc:SAML:2.0:ac:classes:MultiFactor"
    : "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport";

  const attrLines: string[] = [
    `<saml:Attribute Name="email"><saml:AttributeValue>${escapeXmlAttr(params.email)}</saml:AttributeValue></saml:Attribute>`,
  ];
  if (params.givenName) {
    attrLines.push(
      `<saml:Attribute Name="givenName"><saml:AttributeValue>${escapeXmlAttr(params.givenName)}</saml:AttributeValue></saml:Attribute>`
    );
  }
  if (params.familyName) {
    attrLines.push(
      `<saml:Attribute Name="familyName"><saml:AttributeValue>${escapeXmlAttr(params.familyName)}</saml:AttributeValue></saml:Attribute>`
    );
  }
  if (params.displayName) {
    attrLines.push(
      `<saml:Attribute Name="displayName"><saml:AttributeValue>${escapeXmlAttr(params.displayName)}</saml:AttributeValue></saml:Attribute>`
    );
  }

  const unsignedAssertion =
    `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${escapeXmlAttr(assertionId)}" IssueInstant="${now.toISOString()}" Version="2.0">` +
    `<saml:Issuer>${escapeXmlAttr(params.issuer)}</saml:Issuer>` +
    `<saml:Subject>` +
    `<saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${escapeXmlAttr(params.email)}</saml:NameID>` +
    `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
    `<saml:SubjectConfirmationData NotOnOrAfter="${notOnOrAfter.toISOString()}" Recipient="${escapeXmlAttr(params.recipient)}"/>` +
    `</saml:SubjectConfirmation>` +
    `</saml:Subject>` +
    `<saml:Conditions NotBefore="${notBefore.toISOString()}" NotOnOrAfter="${notOnOrAfter.toISOString()}">` +
    `<saml:AudienceRestriction><saml:Audience>${escapeXmlAttr(params.audience)}</saml:Audience></saml:AudienceRestriction>` +
    `</saml:Conditions>` +
    `<saml:AuthnStatement AuthnInstant="${now.toISOString()}">` +
    `<saml:AuthnContext><saml:AuthnContextClassRef>${authnContext}</saml:AuthnContextClassRef></saml:AuthnContext>` +
    `</saml:AuthnStatement>` +
    `<saml:AttributeStatement>${attrLines.join("")}</saml:AttributeStatement>` +
    `</saml:Assertion>`;

  const digestB64 = createHash("sha256")
    .update(canonicalizeXmlFragment(unsignedAssertion), "utf8")
    .digest("base64");

  const signedInfo =
    `<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">` +
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `<ds:SignatureMethod Algorithm="${sigAlgUri}"/>` +
    `<ds:Reference URI="#${escapeXmlAttr(assertionId)}">` +
    `<ds:Transforms>` +
    `<ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>` +
    `<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `</ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>` +
    `<ds:DigestValue>${digestB64}</ds:DigestValue>` +
    `</ds:Reference>` +
    `</ds:SignedInfo>`;

  const sigValueB64 = cryptoSign(
    "sha256",
    Buffer.from(canonicalizeXmlFragment(signedInfo), "utf8"),
    params.privateKeyPem
  ).toString("base64");

  const signatureBlock =
    `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">` +
    signedInfo +
    `<ds:SignatureValue>${sigValueB64}</ds:SignatureValue>` +
    `</ds:Signature>`;

  const issuerClose = "</saml:Issuer>";
  const splitIdx = unsignedAssertion.indexOf(issuerClose) + issuerClose.length;
  const signedAssertion =
    unsignedAssertion.slice(0, splitIdx) +
    signatureBlock +
    unsignedAssertion.slice(splitIdx);

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${responseId}" Version="2.0" IssueInstant="${now.toISOString()}" Destination="${escapeXmlAttr(params.recipient)}">` +
    `<saml:Issuer>${escapeXmlAttr(params.issuer)}</saml:Issuer>` +
    `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
    signedAssertion +
    `</samlp:Response>`
  );
}

function extractXmlAttr(tagText: string, attrName: string): string | null {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*["']([^"']*)["']`, "i");
  const match = regex.exec(tagText);
  return match ? unescapeXmlText(match[1]) : null;
}

function extractSamlAttributeValue(
  assertionXml: string,
  candidateNames: readonly string[]
): string | null {
  const lowerSet = new Set(candidateNames.map((n) => n.toLowerCase()));
  const attrRegex =
    /<(?:[a-z0-9_-]+:)?Attribute\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?Attribute>/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(assertionXml)) !== null) {
    const nameAttr = extractXmlAttr(match[1], "Name");
    if (!nameAttr || !lowerSet.has(nameAttr.toLowerCase())) continue;
    const valMatch =
      /<(?:[a-z0-9_-]+:)?AttributeValue\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?AttributeValue>/i.exec(
        match[2]
      );
    if (valMatch) {
      return unescapeXmlText(valMatch[1].trim());
    }
  }
  return null;
}

export function parseAndValidateSamlResponseXml(params: {
  readonly xml: string;
  readonly expectedAudience: string;
  readonly expectedRecipient: string;
  readonly expectedIssuer: string;
  readonly expectedEmailDomain?: string;
  readonly certPem: string;
  readonly nowDate?: Date;
  readonly clockSkewSeconds?: number;
}): ParsedSamlAssertion {
  const now = params.nowDate ?? new Date();
  const skewMs = (params.clockSkewSeconds ?? 120) * 1000;

  assertSafeSamlXml(params.xml);
  validateSamlCertificatePem(params.certPem, now);
  const cert = new X509Certificate(params.certPem.trim());

  // Status check if present
  const statusMatch = /<(?:[a-z0-9_-]+:)?StatusCode\b([^>]*)\/?>/i.exec(
    params.xml
  );
  if (statusMatch) {
    const statusValue = extractXmlAttr(statusMatch[1], "Value");
    if (
      statusValue &&
      statusValue !== "urn:oasis:names:tc:SAML:2.0:status:Success"
    ) {
      throw new SsoScimEngineError(
        401,
        "422_SAML_INVALID_RESPONSE" as EngineErrorCode,
        `SAML response reported non-success status "${statusValue}".`
      );
    }
  }

  // Destination check if present
  const responseOpenMatch = /<(?:[a-z0-9_-]+:)?Response\b([^>]*)>/i.exec(
    params.xml
  );
  if (responseOpenMatch) {
    const destination = extractXmlAttr(responseOpenMatch[1], "Destination");
    if (destination && destination !== params.expectedRecipient) {
      throw new SsoScimEngineError(
        401,
        "401_SAML_SIGNATURE_INVALID",
        "SAML Response Destination does not match SP ACS URL."
      );
    }
  }

  // XSW Defense: strictly require exactly ONE Assertion element
  const assertionMatches = Array.from(
    params.xml.matchAll(
      /<(?:[a-z0-9_-]+:)?Assertion\b([^>]*)>[\s\S]*?<\/(?:[a-z0-9_-]+:)?Assertion>/gi
    )
  );
  if (assertionMatches.length !== 1) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_INVALID_RESPONSE",
      `Expected exactly 1 SAML Assertion element, found ${assertionMatches.length}.`
    );
  }

  const assertionXml = assertionMatches[0][0];
  const assertionAttrs = assertionMatches[0][1];
  const assertionId = extractXmlAttr(assertionAttrs, "ID");
  if (!assertionId) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_INVALID_RESPONSE",
      "SAML Assertion is missing required ID attribute."
    );
  }

  // Extract & verify embedded XML Signature referencing #assertionId
  const sigMatches = Array.from(
    assertionXml.matchAll(
      /<(?:[a-z0-9_-]+:)?Signature\b[^>]*>[\s\S]*?<\/(?:[a-z0-9_-]+:)?Signature>/gi
    )
  );
  if (sigMatches.length !== 1) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      "SAML Assertion must contain exactly 1 embedded XML Signature."
    );
  }
  const signatureBlock = sigMatches[0][0];

  const signedInfoMatch =
    /<(?:[a-z0-9_-]+:)?SignedInfo\b[^>]*>[\s\S]*?<\/(?:[a-z0-9_-]+:)?SignedInfo>/i.exec(
      signatureBlock
    );
  const sigMethodMatch = /<(?:[a-z0-9_-]+:)?SignatureMethod\b([^>]*)\/?>/i.exec(
    signatureBlock
  );
  const refMatch = /<(?:[a-z0-9_-]+:)?Reference\b([^>]*)>/i.exec(signatureBlock);
  const digestMethodMatch = /<(?:[a-z0-9_-]+:)?DigestMethod\b([^>]*)\/?>/i.exec(
    signatureBlock
  );
  const digestValueMatch =
    /<(?:[a-z0-9_-]+:)?DigestValue\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?DigestValue>/i.exec(
      signatureBlock
    );
  const sigValueMatch =
    /<(?:[a-z0-9_-]+:)?SignatureValue\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?SignatureValue>/i.exec(
      signatureBlock
    );

  if (
    !signedInfoMatch ||
    !sigMethodMatch ||
    !refMatch ||
    !digestMethodMatch ||
    !digestValueMatch ||
    !sigValueMatch
  ) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      "SAML XML Signature is missing required SignedInfo, Reference, DigestValue, or SignatureValue."
    );
  }

  const refUri = extractXmlAttr(refMatch[1], "URI");
  if (refUri !== `#${assertionId}`) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      "SAML Signature Reference URI does not match Assertion ID."
    );
  }

  const sigAlg = (extractXmlAttr(sigMethodMatch[1], "Algorithm") ?? "").toLowerCase();
  const digestAlg = (extractXmlAttr(digestMethodMatch[1], "Algorithm") ?? "").toLowerCase();

  let hashNodeAlg: "sha256" | "sha384" | "sha512";
  if (digestAlg.endsWith("#sha256")) {
    hashNodeAlg = "sha256";
  } else if (digestAlg.endsWith("#sha384")) {
    hashNodeAlg = "sha384";
  } else if (digestAlg.endsWith("#sha512")) {
    hashNodeAlg = "sha512";
  } else {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      `Disallowed SAML DigestMethod algorithm "${digestAlg}".`
    );
  }

  const allowedSigAlgs = new Set([
    "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384",
    "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512",
    "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256",
  ]);
  if (!allowedSigAlgs.has(sigAlg)) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      `Disallowed SAML SignatureMethod algorithm "${sigAlg}".`
    );
  }

  const sigNodeAlg = sigAlg.includes("sha384")
    ? "sha384"
    : sigAlg.includes("sha512")
      ? "sha512"
      : "sha256";

  // Verify Signature over canonicalized SignedInfo
  const signedInfoBuf = Buffer.from(
    canonicalizeXmlFragment(signedInfoMatch[0]),
    "utf8"
  );
  const sigBytes = Buffer.from(
    sigValueMatch[1].replace(/\s+/g, ""),
    "base64"
  );
  const signatureOk = cryptoVerify(
    sigNodeAlg,
    signedInfoBuf,
    cert.publicKey,
    sigBytes
  );
  if (!signatureOk) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      "SAML XML SignatureValue failed verification against configured X.509 certificate."
    );
  }

  // Verify DigestValue over canonicalized Assertion (with Signature removed)
  const unsignedAssertion = assertionXml.replace(signatureBlock, "");
  const expectedDigest = createHash(hashNodeAlg)
    .update(canonicalizeXmlFragment(unsignedAssertion), "utf8")
    .digest();
  const actualDigest = Buffer.from(
    digestValueMatch[1].replace(/\s+/g, ""),
    "base64"
  );
  if (
    expectedDigest.byteLength !== actualDigest.byteLength ||
    !timingSafeEqual(expectedDigest, actualDigest)
  ) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      "SAML Assertion DigestValue does not match canonical assertion bytes."
    );
  }

  // Validate Issuer, Audience, Recipient & Conditions strictly on unsignedAssertion
  const issuerMatch =
    /<(?:[a-z0-9_-]+:)?Issuer\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?Issuer>/i.exec(
      unsignedAssertion
    );
  const issuer = issuerMatch ? unescapeXmlText(issuerMatch[1].trim()) : "";
  if (issuer !== params.expectedIssuer) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      `SAML Issuer "${issuer}" does not match configured IdP Entity ID.`
    );
  }

  const scdMatch =
    /<(?:[a-z0-9_-]+:)?SubjectConfirmationData\b([^>]*)\/?>/i.exec(
      unsignedAssertion
    );
  const recipient = scdMatch ? extractXmlAttr(scdMatch[1], "Recipient") ?? "" : "";
  if (recipient !== params.expectedRecipient) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      "SAML SubjectConfirmationData Recipient does not match SP ACS URL."
    );
  }

  const audienceMatch =
    /<(?:[a-z0-9_-]+:)?Audience\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?Audience>/i.exec(
      unsignedAssertion
    );
  const audience = audienceMatch ? unescapeXmlText(audienceMatch[1].trim()) : "";
  if (audience !== params.expectedAudience) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_SIGNATURE_INVALID",
      "SAML Audience does not match SP Entity ID."
    );
  }

  const condMatch = /<(?:[a-z0-9_-]+:)?Conditions\b([^>]*)\/?>/i.exec(
    unsignedAssertion
  );
  if (!condMatch) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_INVALID_RESPONSE",
      "SAML Assertion is missing required Conditions element."
    );
  }
  const notBeforeRaw = extractXmlAttr(condMatch[1], "NotBefore");
  const notOnOrAfterRaw = extractXmlAttr(condMatch[1], "NotOnOrAfter");
  if (!notOnOrAfterRaw) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_INVALID_RESPONSE",
      "SAML Conditions element is missing NotOnOrAfter timestamp."
    );
  }
  const notOnOrAfter = new Date(notOnOrAfterRaw);
  if (!Number.isFinite(notOnOrAfter.getTime())) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_INVALID_RESPONSE",
      "SAML NotOnOrAfter timestamp is malformed."
    );
  }
  if (now.getTime() >= notOnOrAfter.getTime() + skewMs) {
    throw new SsoScimEngineError(
      401,
      "401_SAML_ASSERTION_EXPIRED",
      "SAML Assertion has expired (NotOnOrAfter exceeded)."
    );
  }
  if (notBeforeRaw) {
    const notBefore = new Date(notBeforeRaw);
    if (!Number.isFinite(notBefore.getTime())) {
      throw new SsoScimEngineError(
        422,
        "422_SAML_INVALID_RESPONSE",
        "SAML NotBefore timestamp is malformed."
      );
    }
    if (now.getTime() + skewMs < notBefore.getTime()) {
      throw new SsoScimEngineError(
        401,
        "401_SAML_ASSERTION_NOT_YET_VALID",
        "SAML Assertion is not yet valid (NotBefore)."
      );
    }
  }

  // Extract email from NameID or email attribute
  const nameIdMatch =
    /<(?:[a-z0-9_-]+:)?NameID\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?NameID>/i.exec(
      unsignedAssertion
    );
  const nameIdValue = nameIdMatch
    ? unescapeXmlText(nameIdMatch[1].trim()).toLowerCase()
    : "";
  const attrEmail = extractSamlAttributeValue(unsignedAssertion, [
    "email",
    "mail",
    "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
  ]);
  const email = isValidEmailSyntax(nameIdValue)
    ? nameIdValue
    : (attrEmail ?? "").trim().toLowerCase();

  if (!isValidEmailSyntax(email)) {
    throw new SsoScimEngineError(
      422,
      "422_SAML_INVALID_RESPONSE",
      "SAML Assertion did not provide a valid email address in NameID or email attribute."
    );
  }

  if (isSharedMailboxEmail(email)) {
    throw new SsoScimEngineError(
      422,
      "422_SHARED_MAILBOX_BLOCKED",
      "Shared or role-based mailboxes cannot sign in via SSO."
    );
  }

  if (params.expectedEmailDomain) {
    const expectedDomain = params.expectedEmailDomain.trim().toLowerCase();
    const actualDomain = normalizeEmailDomain(email);
    if (actualDomain !== expectedDomain) {
      throw new SsoScimEngineError(
        403,
        "403_SSO_EMAIL_DOMAIN_MISMATCH",
        `SAML email domain "@${actualDomain}" does not match verified domain "@${expectedDomain}".`
      );
    }
  }

  const authnCtxMatch =
    /<(?:[a-z0-9_-]+:)?AuthnContextClassRef\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?AuthnContextClassRef>/i.exec(
      unsignedAssertion
    );
  const authnCtx = authnCtxMatch
    ? unescapeXmlText(authnCtxMatch[1].trim()).toLowerCase()
    : "";
  const assertedMfa =
    authnCtx.includes("multifactor") ||
    authnCtx.includes("time-sync") ||
    authnCtx.includes("smartcard") ||
    authnCtx.includes("mobiletwofactor") ||
    authnCtx.includes("refeds.org/profile/mfa");

  return {
    assertionId,
    notOnOrAfterIso: notOnOrAfter.toISOString(),
    issuer,
    audience,
    recipient,
    email,
    givenName: extractSamlAttributeValue(unsignedAssertion, [
      "givenName",
      "firstName",
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname",
    ]),
    familyName: extractSamlAttributeValue(unsignedAssertion, [
      "familyName",
      "lastName",
      "sn",
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname",
    ]),
    displayName: extractSamlAttributeValue(unsignedAssertion, [
      "displayName",
      "name",
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name",
    ]),
    assertedMfa,
  };
}

// =============================================================================
// 6. RFC 7643 / 7644 SCIM 2.0 Parsers, Role Guards & Serializers
// =============================================================================

export type ParsedScimFilter =
  | { readonly field: "userName"; readonly operator: "eq"; readonly value: string }
  | { readonly field: "externalId"; readonly operator: "eq"; readonly value: string }
  | { readonly field: "displayName"; readonly operator: "eq"; readonly value: string }
  | { readonly field: "active"; readonly operator: "eq"; readonly value: boolean };

/**
 * Linear, non-ReDoS RFC 7644 SCIM filter parser supporting:
 * `userName eq "..."`, `externalId eq "..."`, `displayName eq "..."`,
 * and `active eq true|false`.
 */
export function parseScimFilter(rawFilter: string | null | undefined): ParsedScimFilter | null {
  if (!rawFilter || !rawFilter.trim()) {
    return null;
  }
  const input = rawFilter.trim();
  if (input.length > 512) {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_FILTER",
      "SCIM filter exceeds maximum length."
    );
  }

  let idx = 0;
  const skipWs = () => {
    while (idx < input.length && (input[idx] === " " || input[idx] === "\t")) {
      idx += 1;
    }
  };

  skipWs();
  const attrStart = idx;
  while (idx < input.length && /[a-zA-Z0-9._:]/.test(input[idx])) {
    idx += 1;
  }
  const rawAttr = input.slice(attrStart, idx);

  skipWs();
  const opStart = idx;
  while (idx < input.length && /[a-zA-Z]/.test(input[idx])) {
    idx += 1;
  }
  const rawOp = input.slice(opStart, idx).toLowerCase();
  if (rawOp !== "eq") {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_FILTER",
      `Unsupported SCIM filter operator "${rawOp || "missing"}". Only "eq" is supported.`
    );
  }

  skipWs();
  const lowerAttr = rawAttr.toLowerCase();

  if (lowerAttr === "active") {
    const valStart = idx;
    while (idx < input.length && /[a-zA-Z]/.test(input[idx])) {
      idx += 1;
    }
    const boolToken = input.slice(valStart, idx).toLowerCase();
    skipWs();
    if (idx !== input.length || (boolToken !== "true" && boolToken !== "false")) {
      throw new SsoScimEngineError(
        400,
        "400_INVALID_SCIM_FILTER",
        'SCIM "active eq" filter requires boolean literal true or false.'
      );
    }
    return {
      field: "active",
      operator: "eq",
      value: boolToken === "true",
    };
  }

  if (
    lowerAttr !== "username" &&
    lowerAttr !== "externalid" &&
    lowerAttr !== "displayname"
  ) {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_FILTER",
      `Unsupported SCIM filter attribute "${rawAttr}". Supported: userName, externalId, displayName, active.`
    );
  }

  if (input[idx] !== '"') {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_FILTER",
      "SCIM string filter value must be enclosed in double quotes."
    );
  }
  idx += 1;

  let value = "";
  let closed = false;
  while (idx < input.length) {
    const ch = input[idx];
    if (ch === "\\") {
      if (idx + 1 >= input.length) {
        throw new SsoScimEngineError(
          400,
          "400_INVALID_SCIM_FILTER",
          "Unterminated escape sequence in SCIM filter."
        );
      }
      value += input[idx + 1];
      idx += 2;
      continue;
    }
    if (ch === '"') {
      closed = true;
      idx += 1;
      break;
    }
    value += ch;
    idx += 1;
  }

  skipWs();
  if (!closed || idx !== input.length) {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_FILTER",
      "Malformed SCIM filter syntax or unsupported compound operator."
    );
  }

  const canonicalField =
    lowerAttr === "username"
      ? "userName"
      : lowerAttr === "externalid"
        ? "externalId"
        : "displayName";

  return {
    field: canonicalField,
    operator: "eq",
    value,
  };
}

export interface ScimPatchOperation {
  readonly op: "add" | "replace" | "remove";
  readonly path?: string;
  readonly value?: unknown;
}

export function parseScimPatchOperations(
  body: unknown
): readonly ScimPatchOperation[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_PATCH",
      "SCIM PatchOp body must be a JSON object."
    );
  }
  const rec = body as Record<string, unknown>;
  const schemas = rec.schemas;
  if (
    !Array.isArray(schemas) ||
    !schemas.includes(SCIM_PATCH_SCHEMA_URI)
  ) {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_PATCH",
      `SCIM PatchOp requires schema "${SCIM_PATCH_SCHEMA_URI}".`
    );
  }
  if (!Array.isArray(rec.Operations) || rec.Operations.length === 0) {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_PATCH",
      "SCIM PatchOp requires a non-empty Operations array."
    );
  }
  if (rec.Operations.length > 50) {
    throw new SsoScimEngineError(
      400,
      "400_INVALID_SCIM_PATCH",
      "SCIM PatchOp exceeds maximum of 50 operations per request."
    );
  }

  const parsed: ScimPatchOperation[] = [];
  for (const rawOp of rec.Operations) {
    if (!rawOp || typeof rawOp !== "object" || Array.isArray(rawOp)) {
      throw new SsoScimEngineError(
        400,
        "400_INVALID_SCIM_PATCH",
        "Each SCIM PatchOp entry must be an object."
      );
    }
    const opRec = rawOp as Record<string, unknown>;
    const opRaw =
      typeof opRec.op === "string" ? opRec.op.trim().toLowerCase() : "";
    if (opRaw !== "add" && opRaw !== "replace" && opRaw !== "remove") {
      throw new SsoScimEngineError(
        400,
        "400_INVALID_SCIM_PATCH",
        `Unsupported SCIM PatchOp operation "${String(opRec.op)}".`
      );
    }
    const path =
      typeof opRec.path === "string" ? opRec.path.trim() : undefined;
    parsed.push({
      op: opRaw,
      path,
      value: opRec.value,
    });
  }

  return parsed;
}

function inspectRoleCandidateValue(value: unknown): boolean {
  if (typeof value === "string") {
    const normalized = value.trim().toUpperCase();
    return ELEVATED_ROLE_TOKENS.has(normalized);
  }
  if (Array.isArray(value)) {
    return value.some(inspectRoleCandidateValue);
  }
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    return (
      inspectRoleCandidateValue(rec.value) ||
      inspectRoleCandidateValue(rec.display) ||
      inspectRoleCandidateValue(rec.code) ||
      inspectRoleCandidateValue(rec.role) ||
      inspectRoleCandidateValue(rec.name)
    );
  }
  return false;
}

/**
 * Privilege-Ceiling guard for SCIM 2.0 User create/replace/patch payloads.
 * Returns `true` if any explicit role, entitlement, group, or access-level
 * field requests elevated authority (`ORG_OWNER`, `PEOPLE_ADMIN`,
 * `PLATFORM_SUPERADMIN`, `ADMIN`, `SUPERADMIN`).
 */
export function containsElevatedScimRole(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }
  const rec = payload as Record<string, unknown>;
  const directRoleKeys = [
    "roles",
    "groups",
    "entitlements",
    "accessLevel",
    "mem_base_access_level",
  ];
  for (const key of directRoleKeys) {
    if (key in rec && inspectRoleCandidateValue(rec[key])) {
      return true;
    }
  }
  if (Array.isArray(rec.Operations)) {
    for (const op of rec.Operations) {
      if (!op || typeof op !== "object") continue;
      const opRec = op as Record<string, unknown>;
      const pathLower =
        typeof opRec.path === "string" ? opRec.path.trim().toLowerCase() : "";
      if (
        pathLower.startsWith("roles") ||
        pathLower.startsWith("groups") ||
        pathLower.startsWith("entitlements") ||
        pathLower.includes("accesslevel") ||
        pathLower.includes("mem_base_access_level")
      ) {
        if (inspectRoleCandidateValue(opRec.value)) {
          return true;
        }
      } else if (!pathLower && opRec.value && typeof opRec.value === "object") {
        if (containsElevatedScimRole(opRec.value)) {
          return true;
        }
      }
    }
  }
  return false;
}

export interface ScimUserRecordInput {
  readonly empId: string;
  readonly externalId: string | null;
  readonly userName: string;
  readonly legalFullName: string;
  readonly jobTitle: string;
  readonly active: boolean;
  readonly departmentName: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export function serializeScimUser(
  row: ScimUserRecordInput,
  baseUrl: string
): Record<string, unknown> {
  const nameParts = row.legalFullName.trim().split(/\s+/);
  const givenName = nameParts[0] ?? row.legalFullName;
  const familyName =
    nameParts.length > 1 ? nameParts.slice(1).join(" ") : "";
  const normalizedBase = baseUrl.replace(/\/+$/, "");

  const result: Record<string, unknown> = {
    schemas: [SCIM_USER_SCHEMA_URI, SCIM_ENTERPRISE_USER_SCHEMA_URI],
    id: row.empId,
    userName: row.userName,
    name: {
      formatted: row.legalFullName,
      givenName,
      familyName,
    },
    displayName: row.legalFullName,
    title: row.jobTitle,
    emails: [
      {
        value: row.userName,
        type: "work",
        primary: true,
      },
    ],
    active: row.active,
    meta: {
      resourceType: "User",
      created: row.createdAt.toISOString(),
      lastModified: row.updatedAt.toISOString(),
      location: `${normalizedBase}/Users/${row.empId}`,
    },
  };

  if (row.externalId) {
    result.externalId = row.externalId;
  }

  if (row.departmentName) {
    result[SCIM_ENTERPRISE_USER_SCHEMA_URI] = {
      department: row.departmentName,
    };
  }

  return result;
}

export interface ScimGroupRecordInput {
  readonly ouId: string;
  readonly externalId: string | null;
  readonly displayName: string;
  readonly materializedPath: string;
  readonly members: readonly {
    readonly empId: string;
    readonly display: string;
  }[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export function serializeScimGroup(
  row: ScimGroupRecordInput,
  baseUrl: string
): Record<string, unknown> {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const result: Record<string, unknown> = {
    schemas: [SCIM_GROUP_SCHEMA_URI],
    id: row.ouId,
    displayName: row.displayName,
    members: row.members.map((member) => ({
      value: member.empId,
      display: member.display,
      $ref: `${normalizedBase}/Users/${member.empId}`,
    })),
    meta: {
      resourceType: "Group",
      created: row.createdAt.toISOString(),
      lastModified: row.updatedAt.toISOString(),
      location: `${normalizedBase}/Groups/${row.ouId}`,
      ouMaterializedPath: row.materializedPath,
    },
  };

  if (row.externalId) {
    result.externalId = row.externalId;
  }

  return result;
}

export function serializeScimListResponse(params: {
  readonly resources: readonly Record<string, unknown>[];
  readonly totalResults: number;
  readonly startIndex: number;
}): Record<string, unknown> {
  return {
    schemas: [SCIM_LIST_SCHEMA_URI],
    totalResults: params.totalResults,
    startIndex: params.startIndex,
    itemsPerPage: params.resources.length,
    Resources: params.resources,
  };
}

export function serializeScimError(
  status: number,
  detail: string,
  scimType?: string
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    schemas: [SCIM_ERROR_SCHEMA_URI],
    status: String(status),
    detail,
  };
  if (scimType) {
    payload.scimType = scimType;
  }
  return payload;
}

export function buildScimServiceProviderConfig(baseUrl: string): Record<string, unknown> {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  return {
    schemas: [SCIM_SERVICE_PROVIDER_CONFIG_SCHEMA_URI],
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: 100 },
    changePassword: { supported: false },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes: [
      {
        name: "OAuth Bearer Token",
        description: "Tenant-scoped CSPRNG SCIM 2.0 Bearer token authentication.",
        specUri: "https://www.rfc-editor.org/info/rfc6750",
        type: "oauthbearertoken",
        primary: true,
      },
    ],
    meta: {
      location: `${normalizedBase}/ServiceProviderConfig`,
      resourceType: "ServiceProviderConfig",
    },
  };
}

export function buildScimResourceTypes(baseUrl: string): Record<string, unknown> {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const resources = [
    {
      schemas: [SCIM_RESOURCE_TYPE_SCHEMA_URI],
      id: "User",
      name: "User",
      endpoint: "/Users",
      description: "Loombrace tenant employee identity mapped strictly to EMPLOYEE base access.",
      schema: SCIM_USER_SCHEMA_URI,
      schemaExtensions: [
        { schema: SCIM_ENTERPRISE_USER_SCHEMA_URI, required: false },
      ],
      meta: {
        location: `${normalizedBase}/ResourceTypes/User`,
        resourceType: "ResourceType",
      },
    },
    {
      schemas: [SCIM_RESOURCE_TYPE_SCHEMA_URI],
      id: "Group",
      name: "Group",
      endpoint: "/Groups",
      description: "Loombrace organization unit (org_units) directory grouping.",
      schema: SCIM_GROUP_SCHEMA_URI,
      meta: {
        location: `${normalizedBase}/ResourceTypes/Group`,
        resourceType: "ResourceType",
      },
    },
  ];
  return serializeScimListResponse({
    resources,
    totalResults: resources.length,
    startIndex: 1,
  });
}

export function buildScimSchemas(baseUrl: string): Record<string, unknown> {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const resources = [
    {
      id: SCIM_USER_SCHEMA_URI,
      name: "User",
      description: "SCIM 2.0 Core User Schema",
      attributes: [
        { name: "userName", type: "string", multiValued: false, required: true, uniqueness: "server" },
        { name: "name", type: "complex", multiValued: false, required: false },
        { name: "displayName", type: "string", multiValued: false, required: false },
        { name: "title", type: "string", multiValued: false, required: false },
        { name: "emails", type: "complex", multiValued: true, required: false },
        { name: "active", type: "boolean", multiValued: false, required: false },
      ],
      meta: {
        resourceType: "Schema",
        location: `${normalizedBase}/Schemas/${SCIM_USER_SCHEMA_URI}`,
      },
    },
    {
      id: SCIM_GROUP_SCHEMA_URI,
      name: "Group",
      description: "SCIM 2.0 Core Group Schema (mapped to org_units)",
      attributes: [
        { name: "displayName", type: "string", multiValued: false, required: true },
        { name: "members", type: "complex", multiValued: true, required: false },
      ],
      meta: {
        resourceType: "Schema",
        location: `${normalizedBase}/Schemas/${SCIM_GROUP_SCHEMA_URI}`,
      },
    },
  ];
  return serializeScimListResponse({
    resources,
    totalResults: resources.length,
    startIndex: 1,
  });
}
