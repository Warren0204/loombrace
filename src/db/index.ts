import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import * as schema from "./schema";

export type LoombraceSchema = typeof schema;
export type LoombraceDb = PostgresJsDatabase<LoombraceSchema>;
export type LoombraceTx = Parameters<
  Parameters<LoombraceDb["transaction"]>[0]
>[0];

interface GlobalDbCache {
  __loombraceSql?: Sql;
  __loombraceDb?: LoombraceDb;
}

const globalForDb = globalThis as unknown as GlobalDbCache;

function requiresTls(connectionUrl: string): boolean {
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

function resolveDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL is not configured. Set DATABASE_URL in .env.local or the runtime environment before executing database queries."
    );
  }
  return url;
}

/**
 * Returns the cached `postgres` SQL client, initializing lazily on first use.
 * Safe to import during Next.js static prerendering when `DATABASE_URL` is unset.
 */
export function getSqlClient(): Sql {
  if (!globalForDb.__loombraceSql) {
    const connectionUrl = resolveDatabaseUrl();
    globalForDb.__loombraceSql = postgres(connectionUrl, {
      prepare: false,
      max: 10,
      idle_timeout: 20,
      connect_timeout: 10,
      ssl: requiresTls(connectionUrl) ? "require" : undefined,
    });
  }
  return globalForDb.__loombraceSql;
}

/**
 * Returns the cached Drizzle ORM instance bound to Loombrace's 29-table schema,
 * initializing lazily on first query or transaction.
 */
export function getDb(): LoombraceDb {
  if (!globalForDb.__loombraceDb) {
    globalForDb.__loombraceDb = drizzle(getSqlClient(), { schema });
  }
  return globalForDb.__loombraceDb;
}

/**
 * Gracefully closes the cached PostgreSQL pool (useful in scripts and tests).
 */
export async function closeDb(): Promise<void> {
  if (globalForDb.__loombraceSql) {
    await globalForDb.__loombraceSql.end({ timeout: 5 });
    globalForDb.__loombraceSql = undefined;
    globalForDb.__loombraceDb = undefined;
  }
}

/**
 * Lazy proxy over `getDb()` so callers can import `db` without throwing at
 * module load time when `DATABASE_URL` is absent (e.g., static builds).
 */
export const db: LoombraceDb = new Proxy({} as LoombraceDb, {
  get(_target, prop, receiver) {
    if (prop === "then") {
      return undefined;
    }
    if (prop === Symbol.toStringTag) {
      return "LoombraceDb";
    }
    const instance = getDb();
    const value: unknown = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
  has(_target, prop) {
    return Reflect.has(getDb(), prop);
  },
  ownKeys() {
    return Reflect.ownKeys(getDb());
  },
  getOwnPropertyDescriptor(_target, prop) {
    return Reflect.getOwnPropertyDescriptor(getDb(), prop);
  },
});

export { schema };
