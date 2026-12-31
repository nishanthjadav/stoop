// Accounts, profiles, saved addresses, and what is remembered from the listings service.
// Everything is Postgres.
//
//   - With DATABASE_URL set (postgres://...), it connects to that server. On Vercel, adding
//     a Neon database from the project's Storage tab sets DATABASE_URL for you.
//   - Without it, on your own machine, it runs an embedded Postgres (PGlite) that keeps its
//     data in the folder ./stoop-data, so there is nothing to install or start.
//
// Statements mark values with "?", which becomes $1, $2, and so on. Times are stored as
// milliseconds, which is why counts and times are BIGINT.

import "server-only";
import { io } from "next/cache";
import { Pool, types } from "pg";

/** A value that can be stored. */
export type Value = string | number | null;

/** Anything that runs a Postgres statement: a connection pool, or the embedded database. */
interface Runner {
  query(sql: string, args?: Value[]): Promise<{ rows: Record<string, unknown>[] }>;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS login_tokens (
     token_hash TEXT PRIMARY KEY,
     email TEXT NOT NULL,
     expires_at BIGINT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     id_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at BIGINT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS profiles (
     user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     office_city TEXT,
     office_address TEXT,
     office_lat DOUBLE PRECISION,
     office_lng DOUBLE PRECISION,
     travel_mode TEXT NOT NULL DEFAULT 'transit',
     max_minutes BIGINT NOT NULL DEFAULT 35,
     rent_min BIGINT,
     rent_max BIGINT,
     bedrooms BIGINT NOT NULL DEFAULT 1,
     stay_months BIGINT NOT NULL DEFAULT 12,
     priorities TEXT NOT NULL DEFAULT '[]',
     alerts BIGINT NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS saved_addresses (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     city TEXT NOT NULL,
     address TEXT NOT NULL,
     label TEXT NOT NULL,
     lat DOUBLE PRECISION NOT NULL,
     lng DOUBLE PRECISION NOT NULL,
     floor BIGINT,
     facing TEXT,
     asking_rent BIGINT,
     score BIGINT,
     created_at TEXT NOT NULL,
     UNIQUE (user_id, city, address)
   )`,
  // Answers from the listings service, kept so that the same search is not paid for twice.
  `CREATE TABLE IF NOT EXISTS listing_cache (
     key TEXT PRIMARY KEY,
     fetched_at BIGINT NOT NULL,
     payload TEXT NOT NULL
   )`,
  // Requests made to a paid service in each calendar month, to stay inside its allowance.
  `CREATE TABLE IF NOT EXISTS api_usage (
     service TEXT NOT NULL,
     month TEXT NOT NULL,
     calls BIGINT NOT NULL,
     PRIMARY KEY (service, month)
   )`,
];

/** Columns added after the first release, for databases created before them. */
const ADDED_COLUMNS: { table: string; column: string; definition: string }[] = [
  { table: "profiles", column: "stay_months", definition: "BIGINT NOT NULL DEFAULT 12" },
];

// Kept on `globalThis` so that a code reload in development reuses the open database
// instead of opening the embedded one a second time.
const shared = globalThis as typeof globalThis & {
  stoopDatabase?: { runner: Promise<Runner>; ready: Promise<void> | null };
};

async function open(): Promise<Runner> {
  const url = process.env.DATABASE_URL;
  if (url) {
    // BIGINT arrives as text by default; every BIGINT here is a count or a time that fits a number.
    types.setTypeParser(types.builtins.INT8, Number);
    // A few connections are plenty: on Vercel each instance handles one request at a time.
    return new Pool({ connectionString: url, max: 3 });
  }
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL is not set. Add a Neon Postgres database from the Vercel project's Storage tab.");
  }
  // Loaded only when used, so a deployment with DATABASE_URL never loads the embedded database.
  const { PGlite } = await import("@electric-sql/pglite");
  return new PGlite("./stoop-data");
}

async function prepare(runner: Runner): Promise<void> {
  for (const statement of SCHEMA) await runner.query(statement);
  for (const { table, column, definition } of ADDED_COLUMNS) {
    await runner.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
  }
}

/** Run a statement, creating the tables on first use. */
export async function query<Row = Record<string, unknown>>(sql: string, args: Value[] = []): Promise<Row[]> {
  // The embedded database can answer without real waiting, which would let Next.js treat the
  // result as something it may prerender. Account data must always be read at request time.
  await io();
  const database = (shared.stoopDatabase ??= { runner: open(), ready: null });
  let runner: Runner;
  try {
    runner = await database.runner;
    database.ready ??= prepare(runner);
    await database.ready;
  } catch (error) {
    // Forget a failed start so the next request tries again.
    shared.stoopDatabase = undefined;
    throw error;
  }
  // No statement in the app has a "?" inside a quoted string.
  let index = 0;
  const result = await runner.query(
    sql.replace(/\?/g, () => `$${++index}`),
    args,
  );
  return result.rows as Row[];
}

/** For tests only: point the app at a fresh database. */
export function useDatabaseForTests(runner: Runner): void {
  shared.stoopDatabase = { runner: Promise.resolve(runner), ready: null };
}
