import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

/**
 * Shared Vitest environment setup.
 *
 * Uses native Node 26 `process.loadEnvFile(".env.local")` when `.env.local`
 * exists locally while preserving pre-populated CI environment variables
 * (`DATABASE_URL`, `BETTER_AUTH_SECRET`, `APP_URL`). Never logs secrets.
 */
const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  process.loadEnvFile(envLocalPath);
}
