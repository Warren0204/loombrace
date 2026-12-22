import { z } from "zod";

export const UUID_PARAM_SCHEMA = z.string().uuid();

export const ssoProtocolSchema = z.enum(["OIDC", "SAML_2_0"]);
export const ssoStatusSchema = z.enum(["DRAFT", "ACTIVE", "DISABLED"]);

const baseIdpCreateFields = {
  dmnId: z.string().uuid(),
  displayName: z.string().trim().min(2).max(120),
  status: ssoStatusSchema.optional().default("DRAFT"),
  enforceSsoOnly: z.boolean().optional().default(false),
  jitProvisioningEnabled: z.boolean().optional().default(false),
};

export const createOidcIdpSchema = z
  .object({
    protocol: z.literal("OIDC"),
    ...baseIdpCreateFields,
    oidcIssuerUrl: z.string().trim().min(8).max(512),
    oidcClientId: z.string().trim().min(1).max(256),
    oidcClientSecret: z.string().min(1).max(1024).optional(),
    oidcAuthorizationEndpoint: z.string().trim().min(8).max(512).optional(),
    oidcTokenEndpoint: z.string().trim().min(8).max(512).optional(),
    oidcJwksUri: z.string().trim().min(8).max(512).optional(),
    oidcScopes: z
      .string()
      .trim()
      .min(6)
      .max(256)
      .optional()
      .default("openid email profile"),
  })
  .strict();

export const createSamlIdpSchema = z
  .object({
    protocol: z.literal("SAML_2_0"),
    ...baseIdpCreateFields,
    samlEntityId: z.string().trim().min(3).max(512),
    samlSsoUrl: z.string().trim().min(8).max(512),
    samlX509CertPem: z.string().trim().min(64).max(16_384),
    samlNameIdFormat: z
      .string()
      .trim()
      .min(10)
      .max(256)
      .optional()
      .default("urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"),
  })
  .strict();

export const createIdpSchema = z.discriminatedUnion("protocol", [
  createOidcIdpSchema,
  createSamlIdpSchema,
]);

export const updateIdpSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    status: ssoStatusSchema.optional(),
    enforceSsoOnly: z.boolean().optional(),
    jitProvisioningEnabled: z.boolean().optional(),
    oidcIssuerUrl: z.string().trim().min(8).max(512).optional(),
    oidcClientId: z.string().trim().min(1).max(256).optional(),
    oidcClientSecret: z.string().min(1).max(1024).optional(),
    oidcAuthorizationEndpoint: z.string().trim().min(8).max(512).optional(),
    oidcTokenEndpoint: z.string().trim().min(8).max(512).optional(),
    oidcJwksUri: z.string().trim().min(8).max(512).optional(),
    oidcScopes: z.string().trim().min(6).max(256).optional(),
    samlEntityId: z.string().trim().min(3).max(512).optional(),
    samlSsoUrl: z.string().trim().min(8).max(512).optional(),
    samlX509CertPem: z.string().trim().min(64).max(16_384).optional(),
    samlNameIdFormat: z.string().trim().min(10).max(256).optional(),
  })
  .strict();

export const createScimTokenSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    expiresInDays: z.number().int().min(1).max(730).nullable().optional(),
  })
  .strict();

export const revokeScimTokenSchema = z.object({}).strict();

export const ssoDiscoverSchema = z
  .object({
    email: z.string().trim().min(5).max(254),
  })
  .strict();

export const samlAcsJsonSchema = z
  .object({
    SAMLResponse: z.string().min(16).max(100_000),
    RelayState: z.string().max(1024).optional(),
  })
  .strict();

export type CreateIdpInput = z.infer<typeof createIdpSchema>;
export type UpdateIdpInput = z.infer<typeof updateIdpSchema>;
export type CreateScimTokenInput = z.infer<typeof createScimTokenSchema>;
