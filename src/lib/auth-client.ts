import { passkeyClient } from "@better-auth/passkey/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * Browser-safe Better Auth v1.x React client using same-origin `/api/auth`
 * resolution (zero hardcoded hostnames) with TOTP 2FA and WebAuthn Passkeys.
 */
export const authClient = createAuthClient({
  plugins: [twoFactorClient(), passkeyClient()],
});
