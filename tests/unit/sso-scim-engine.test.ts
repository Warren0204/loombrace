import { createHmac, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildOidcAuthorizationUrl,
  buildSamlSpMetadataXml,
  buildSignedSamlResponseXml,
  containsElevatedScimRole,
  decryptSecretAtRest,
  encryptSecretAtRest,
  generatePkcePair,
  generateRuntimeSelfSignedX509CertPair,
  generateScimBearerToken,
  hashScimBearerToken,
  parseAndValidateSamlResponseXml,
  parseScimFilter,
  parseScimPatchOperations,
  SCIM_PATCH_SCHEMA_URI,
  serializeScimError,
  serializeScimGroup,
  serializeScimListResponse,
  serializeScimUser,
  signOidcTxCookiePayload,
  SsoScimEngineError,
  validateIdpEndpointUrl,
  validateSamlCertificatePem,
  verifyOidcIdTokenJwt,
  verifyOidcTxCookiePayload,
  verifyScimTokenHash,
} from "@/lib/workspace/sso-scim-engine";

function makeJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  signFn: (signingInput: Buffer) => Buffer
): string {
  const h = Buffer.from(JSON.stringify(header), "utf8").toString("base64url");
  const p = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = Buffer.from(`${h}.${p}`, "ascii");
  const sig = signFn(signingInput).toString("base64url");
  return `${h}.${p}.${sig}`;
}

describe("Pure Enterprise SSO & SCIM 2.0 Engine", () => {
  it("enforces HTTPS-only SSRF guards on IdP endpoint URLs", () => {
    expect(validateIdpEndpointUrl("https://idp.cebuwave.example/authorize").ok).toBe(true);

    for (const blocked of [
      "",
      "http://idp.cebuwave.example/authorize",
      "javascript:alert(1)",
      "https://user:pass@idp.cebuwave.example/authorize",
      "https://localhost/authorize",
      "https://127.0.0.1/authorize",
      "https://10.0.0.5/authorize",
      "https://172.16.0.10/authorize",
      "https://192.168.1.2/authorize",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/authorize",
      "https://[fc00::1]/authorize",
      "https://idp.internal/authorize",
    ]) {
      expect(validateIdpEndpointUrl(blocked).ok, `expected blocked: ${blocked}`).toBe(false);
    }
  });

  it("encrypts and decrypts OIDC secrets via HKDF + AES-256-GCM and rejects tampering", () => {
    const master = "unit-test-master-secret-at-least-32-bytes";
    const plaintext = "synthetic-oidc-client-value-0001";
    const envelope = encryptSecretAtRest(plaintext, master);
    expect(envelope.startsWith("v1:")).toBe(true);
    expect(envelope).not.toContain(plaintext);
    expect(decryptSecretAtRest(envelope, master)).toBe(plaintext);

    const parts = envelope.split(":");
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]!.slice(0, -2)}AA`;
    expect(() => decryptSecretAtRest(tampered, master)).toThrow();
    expect(() => decryptSecretAtRest(envelope, "different-master-secret-32-bytes-ok")).toThrow();
  });

  it("rejects AES-256-GCM envelopes with a truncated authentication tag", () => {
    const master = "unit-test-master-secret-at-least-32-bytes";
    const plaintext = "synthetic-oidc-client-value-0002";
    const envelope = encryptSecretAtRest(plaintext, master);
    const [version, ivB64, tagB64, ctB64] = envelope.split(":");
    const fullTag = Buffer.from(tagB64!, "base64url");
    expect(fullTag.length).toBe(16);

    const truncatedTagB64 = fullTag.subarray(0, 12).toString("base64url");
    const truncatedEnvelope = `${version}:${ivB64}:${truncatedTagB64}:${ctB64}`;

    expect(() => decryptSecretAtRest(truncatedEnvelope, master)).toThrow(
      /authentication tag length/i
    );
  });

  it("generates CSPRNG SCIM bearer tokens with constant-time SHA-256 verification", () => {
    const generated = generateScimBearerToken();
    expect(generated.rawToken.startsWith("lb_scim_")).toBe(true);
    expect(generated.rawToken.length).toBeGreaterThanOrEqual(48);
    expect(generated.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashScimBearerToken(generated.rawToken)).toBe(generated.tokenHash);
    expect(verifyScimTokenHash(generated.rawToken, generated.tokenHash)).toBe(true);
    expect(verifyScimTokenHash(`${generated.rawToken}x`, generated.tokenHash)).toBe(false);
    expect(verifyScimTokenHash(generated.rawToken, "not-a-hex-hash")).toBe(false);
  });

  it("builds PKCE S256 auth URL and validates signed OIDC transaction cookie TTL & tampering", () => {
    const pkce = generatePkcePair();
    expect(pkce.codeChallengeMethod).toBe("S256");
    expect(pkce.codeChallenge).not.toBe(pkce.codeVerifier);

    const authUrl = buildOidcAuthorizationUrl({
      authorizationEndpoint: "https://idp.cebuwave.example/authorize",
      clientId: "cid-1",
      redirectUri: "http://localhost:3000/api/auth/sso/oidc/idp-1/callback",
      scope: "openid email profile",
      state: "st-1",
      nonce: "nn-1",
      codeChallenge: pkce.codeChallenge,
    });
    expect(authUrl).toContain("code_challenge_method=S256");

    const master = "unit-test-master-secret-at-least-32-bytes";
    const nowMs = Date.now();
    const signed = signOidcTxCookiePayload(
      {
        idpId: "idp-1",
        state: "st-1",
        nonce: "nn-1",
        codeVerifier: pkce.codeVerifier,
        issuedAtMs: nowMs,
      },
      master
    );
    expect(verifyOidcTxCookiePayload(signed, master, nowMs + 60_000).state).toBe("st-1");
    expect(() => verifyOidcTxCookiePayload(signed, master, nowMs + 11 * 60_000)).toThrow(
      SsoScimEngineError
    );
    expect(() => verifyOidcTxCookiePayload(`${signed}x`, master, nowMs)).toThrow(
      SsoScimEngineError
    );
  });

  it("verifies RS256 and ES256 OIDC ID tokens and rejects alg:none, HS256, wrong claims, unverified email, and domain mismatch", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const now = Math.floor(Date.now() / 1000);
    const baseClaims = {
      iss: "https://idp.cebuwave.example",
      aud: "client-1",
      exp: now + 300,
      nbf: now - 10,
      nonce: "nonce-123",
      sub: "sub-001",
      email: "elena.reyes@cebuwave.example",
      email_verified: true,
      name: "Elena Reyes",
      amr: ["mfa", "otp"],
    };

    const rsJwt = makeJwt({ alg: "RS256", typ: "JWT" }, baseClaims, (buf) =>
      cryptoSign("RSA-SHA256", buf, rsa.privateKey)
    );
    const verifiedRs = verifyOidcIdTokenJwt({
      idToken: rsJwt,
      expectedIssuer: "https://idp.cebuwave.example",
      expectedAudience: "client-1",
      expectedNonce: "nonce-123",
      publicKeyPemOrJwk: rsa.publicKey,
      expectedEmailDomain: "cebuwave.example",
      nowSeconds: now,
    });
    expect(verifiedRs.email).toBe("elena.reyes@cebuwave.example");
    expect(verifiedRs.assertedMfa).toBe(true);

    const esJwt = makeJwt({ alg: "ES256", typ: "JWT" }, baseClaims, (buf) =>
      cryptoSign("SHA256", buf, { key: ec.privateKey, dsaEncoding: "ieee-p1363" })
    );
    const verifiedEs = verifyOidcIdTokenJwt({
      idToken: esJwt,
      expectedIssuer: "https://idp.cebuwave.example",
      expectedAudience: "client-1",
      expectedNonce: "nonce-123",
      publicKeyPemOrJwk: ec.publicKey,
      expectedEmailDomain: "cebuwave.example",
      nowSeconds: now,
    });
    expect(verifiedEs.email).toBe("elena.reyes@cebuwave.example");

    // alg: none rejected
    const noneJwt = makeJwt({ alg: "none" }, baseClaims, () => Buffer.alloc(0));
    expect(() =>
      verifyOidcIdTokenJwt({
        idToken: noneJwt,
        expectedIssuer: baseClaims.iss,
        expectedAudience: baseClaims.aud,
        expectedNonce: baseClaims.nonce,
        publicKeyPemOrJwk: rsa.publicKey,
        nowSeconds: now,
      })
    ).toThrow(SsoScimEngineError);

    // HS256 algorithm confusion rejected
    const hsJwt = makeJwt({ alg: "HS256" }, baseClaims, (buf) =>
      createHmac("sha256", "wrong-sym").update(buf).digest()
    );
    expect(() =>
      verifyOidcIdTokenJwt({
        idToken: hsJwt,
        expectedIssuer: baseClaims.iss,
        expectedAudience: baseClaims.aud,
        expectedNonce: baseClaims.nonce,
        publicKeyPemOrJwk: rsa.publicKey,
        nowSeconds: now,
      })
    ).toThrow(SsoScimEngineError);

    // Wrong issuer, aud, nonce, email_verified=false, domain mismatch
    const badScenarios = [
      { ...baseClaims, iss: "https://evil.example" },
      { ...baseClaims, aud: "wrong-client" },
      { ...baseClaims, nonce: "wrong-nonce" },
      { ...baseClaims, email_verified: false },
      { ...baseClaims, email: "alice@other.example" },
    ];
    for (const claims of badScenarios) {
      const jwt = makeJwt({ alg: "RS256" }, claims, (buf) =>
        cryptoSign("RSA-SHA256", buf, rsa.privateKey)
      );
      expect(() =>
        verifyOidcIdTokenJwt({
          idToken: jwt,
          expectedIssuer: baseClaims.iss,
          expectedAudience: baseClaims.aud,
          expectedNonce: baseClaims.nonce,
          publicKeyPemOrJwk: rsa.publicKey,
          expectedEmailDomain: "cebuwave.example",
          nowSeconds: now,
        })
      ).toThrow(SsoScimEngineError);
    }
  });

  it("validates runtime-generated SAML X.509 certs, rejects XXE/tampering, and accepts validly signed assertions", () => {
    const pair = generateRuntimeSelfSignedX509CertPair({
      commonName: "saml-unit.cebuwave.example",
      validDays: 30,
      keyType: "rsa",
    });
    const certMeta = validateSamlCertificatePem(pair.certPem);
    expect(certMeta.sha256Fingerprint).toBe(pair.sha256Fingerprint);

    // Reject expired cert
    const future = new Date(Date.now() + 90 * 86_400_000);
    expect(() => validateSamlCertificatePem(pair.certPem, future)).toThrow(
      SsoScimEngineError
    );

    // Reject private key PEM mistakenly pasted as cert
    expect(() => validateSamlCertificatePem(pair.privateKeyPem)).toThrow(
      SsoScimEngineError
    );

    const metadataXml = buildSamlSpMetadataXml({
      spEntityId: "http://localhost:3000/api/auth/sso/saml/idp-1/metadata",
      acsUrl: "http://localhost:3000/api/auth/sso/saml/idp-1/acs",
    });
    expect(metadataXml).toContain("WantAssertionsSigned=\"true\"");

    const signedXml = buildSignedSamlResponseXml({
      assertionId: "_assert_001",
      issuer: "https://idp.cebuwave.example/saml",
      audience: "http://localhost:3000/api/auth/sso/saml/idp-1/metadata",
      recipient: "http://localhost:3000/api/auth/sso/saml/idp-1/acs",
      email: "bea.navarro@cebuwave.example",
      displayName: "Bea Navarro",
      privateKeyPem: pair.privateKeyPem,
      keyType: "rsa",
      assertedMfa: true,
    });
    const parsed = parseAndValidateSamlResponseXml({
      xml: signedXml,
      expectedIssuer: "https://idp.cebuwave.example/saml",
      expectedAudience: "http://localhost:3000/api/auth/sso/saml/idp-1/metadata",
      expectedRecipient: "http://localhost:3000/api/auth/sso/saml/idp-1/acs",
      expectedEmailDomain: "cebuwave.example",
      certPem: pair.certPem,
    });
    expect(parsed.assertionId).toBe("_assert_001");
    expect(parsed.email).toBe("bea.navarro@cebuwave.example");
    expect(parsed.assertedMfa).toBe(true);

    // Tampered assertion must fail digest check
    const tamperedXml = signedXml.replace(
      "bea.navarro@cebuwave.example",
      "owner.evil@cebuwave.example"
    );
    expect(() =>
      parseAndValidateSamlResponseXml({
        xml: tamperedXml,
        expectedIssuer: "https://idp.cebuwave.example/saml",
        expectedAudience: "http://localhost:3000/api/auth/sso/saml/idp-1/metadata",
        expectedRecipient: "http://localhost:3000/api/auth/sso/saml/idp-1/acs",
        expectedEmailDomain: "cebuwave.example",
        certPem: pair.certPem,
      })
    ).toThrow(SsoScimEngineError);

    // XXE DTD attack rejected
    const xxeXml = `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${signedXml}`;
    expect(() =>
      parseAndValidateSamlResponseXml({
        xml: xxeXml,
        expectedIssuer: "https://idp.cebuwave.example/saml",
        expectedAudience: "http://localhost:3000/api/auth/sso/saml/idp-1/metadata",
        expectedRecipient: "http://localhost:3000/api/auth/sso/saml/idp-1/acs",
        certPem: pair.certPem,
      })
    ).toThrow(SsoScimEngineError);
  });

  it("parses RFC 7644 SCIM filters, PatchOps, elevated role guards, and serializers", () => {
    expect(parseScimFilter('userName eq "bea.navarro@cebuwave.example"')).toEqual({
      field: "userName",
      operator: "eq",
      value: "bea.navarro@cebuwave.example",
    });
    expect(parseScimFilter("active eq false")).toEqual({
      field: "active",
      operator: "eq",
      value: false,
    });
    expect(() => parseScimFilter('userName co "bea"')).toThrow(SsoScimEngineError);
    expect(() => parseScimFilter('userName eq "a" and active eq true')).toThrow(
      SsoScimEngineError
    );

    const ops = parseScimPatchOperations({
      schemas: [SCIM_PATCH_SCHEMA_URI],
      Operations: [{ op: "replace", path: "active", value: false }],
    });
    expect(ops).toHaveLength(1);
    expect(ops[0]?.op).toBe("replace");

    expect(
      containsElevatedScimRole({ roles: [{ value: "ORG_OWNER" }] })
    ).toBe(true);
    expect(
      containsElevatedScimRole({
        Operations: [{ op: "add", path: "roles", value: ["PEOPLE_ADMIN"] }],
      })
    ).toBe(true);
    expect(
      containsElevatedScimRole({ userName: "new@cebuwave.example", active: true })
    ).toBe(false);

    const now = new Date();
    const userDto = serializeScimUser(
      {
        empId: "e-1",
        externalId: "ext-1",
        userName: "new@cebuwave.example",
        legalFullName: "New User",
        jobTitle: "Engineer",
        active: true,
        departmentName: "Operations",
        createdAt: now,
        updatedAt: now,
      },
      "http://localhost:3000/api/scim/v2"
    );
    expect(userDto.id).toBe("e-1");

    const grpDto = serializeScimGroup(
      {
        ouId: "ou-1",
        externalId: "grp-1",
        displayName: "Operations",
        materializedPath: "/hq/operations/",
        members: [{ empId: "e-1", display: "New User" }],
        createdAt: now,
        updatedAt: now,
      },
      "http://localhost:3000/api/scim/v2"
    );
    expect(grpDto.id).toBe("ou-1");

    const list = serializeScimListResponse({
      resources: [userDto],
      totalResults: 1,
      startIndex: 1,
    });
    expect(list.totalResults).toBe(1);

    const err = serializeScimError(401, "Unauthorized", "invalidToken");
    expect(err.status).toBe("401");
  });
});
