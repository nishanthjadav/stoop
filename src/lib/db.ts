// Accounts, profiles, saved addresses, and what is remembered from the listings service.
//
// DATABASE_URL picks the database:
//   - unset, or file:./stoop.db   a plain SQLite file on your machine. Vercel has no writable
//                                 disk, so this is for local use only.
//   - postgres://...              Postgres, such as a Neon database added from Vercel's
//                                 Storage tab, which sets DATABASE_URL for you.
//   - libsql://...                a hosted Turso database, with DATABASE_AUTH_TOKEN.
//
// Every statement in the app is written to run unchanged on SQLite and Postgres: "?" marks
// a value (turned into $1, $2... for Postgres), and the table definitions below use
// INTEGER and REAL, which become BIGINT and DOUBLE PRECISION there.

import "server-only";
import { io } from "next/cache";
import { createClient, type Client } from "@libsql/client";
import { Pool, types } from "pg";

/** A value that can be stored. */
export type Value = string | number | null;

let ready: Promise<void> | null = null;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS login_tokens (
     token_hash TEXT PRIMARY KEY,
     email TEXT NOT NULL,
     expires_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     id_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS profiles (
     user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     office_city TEXT,
     office_address TEXT,
     office_lat REAL,
     office_lng REAL,
     travel_mode TEXT NOT NULL DEFAULT 'transit',
     max_minutes INTEGER NOT NULL DEFAULT 35,
     rent_min INTEGER,
     rent_max INTEGER,
     bedrooms INTEGER NOT NULL DEFAULT 1,
     stay_months INTEGER NOT NULL DEFAULT 12,
     priorities TEXT NOT NULL DEFAULT '[]',
     alerts INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS saved_addresses (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     city TEXT NOT NULL,
     address TEXT NOT NULL,
     label TEXT NOT NULL,
     lat REAL NOT NULL,
     lng REAL NOT NULL,
     floor INTEGER,
     facing TEXT,
     asking_rent INTEGER,
     score INTEGER,
     created_at TEXT NOT NULL,
     UNIQUE (user_id, city, address)
   )`,
  // Answers from the listings service, kept so that the same search is not paid for twice.
  `CREATE TABLE IF NOT EXISTS listing_cache (
     key TEXT PRIMARY KEY,
     fetched_at INTEGER NOT NULL,
     payload TEXT NOT NULL
   )`,
  // Requests made to a paid service in each calendar month, to stay inside its allowance.
  `CREATE TABLE IF NOT EXISTS api_usage (
     service TEXT NOT NULL,
     month TEXT NOT NULL,
     calls INTEGER NOT NULL,
     PRIMARY KEY (service, month)
   )`,
];

/** Columns added after the first release, for databases created before them. */
const ADDED_COLUMNS: { table: string; column: string; definition: string }[] = [
  { table: "profiles", column: "stay_months", definition: "INTEGER NOT NULL DEFAULT 12" },
];

/** One kind of database: how to set it up and how to run a statement on it. */
interface Engine {
  prepare(): Promise<void>;
  run(sql: string, args: Value[]): Promise<Record<string, unknown>[]>;
}

function sqliteEngine(url: string): Engine {
  const client: Client = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
  return {
    async prepare() {
      await client.batch(SCHEMA, "write");
      for (const { table, column, definition } of ADDED_COLUMNS) {
        const columns = await client.execute(`PRAGMA table_info(${table})`);
        if (!columns.rows.some((row) => row.name === column)) {
          await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
    },
    async run(sql, args) {
      return (await client.execute({ sql, args })).rows as unknown as Record<string, unknown>[];
    },
  };
}

/** Table definitions written for SQLite, in Postgres's words. Times are in milliseconds, which need BIGINT. */
const forPostgres = (ddl: string) => ddl.replace(/\bINTEGER\b/g, "BIGINT").replace(/\bREAL\b/g, "DOUBLE PRECISION");

/** Anything that runs a Postgres statement: a connection pool here, an in-process database in tests. */
interface PostgresRunner {
  query(sql: string, args?: Value[]): Promise<{ rows: Record<string, unknown>[] }>;
}

function postgresEngine(pool: PostgresRunner): Engine {
  return {
    async prepare() {
      for (const statement of SCHEMA) await pool.query(forPostgres(statement));
      for (const { table, column, definition } of ADDED_COLUMNS) {
        await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${forPostgres(definition)}`);
      }
    },
    async run(sql, args) {
      // "?" becomes $1, $2, and so on. No statement in the app has a "?" inside a quoted string.
      let index = 0;
      return (await pool.query(sql.replace(/\?/g, () => `$${++index}`), args)).rows;
    },
  };
}

let engine: Engine | null = null;

function connect(): Engine {
  if (engine) return engine;
  const url = process.env.DATABASE_URL || "file:./stoop.db";
  if (/^postgres(ql)?:\/\//i.test(url)) {
    // BIGINT arrives as text by default; every BIGINT here is a count or a time that fits a number.
    types.setTypeParser(types.builtins.INT8, Number);
    // A few connections are plenty: on Vercel each instance handles one request at a time.
    engine = postgresEngine(new Pool({ connectionString: url, max: 3 }));
  } else {
    engine = sqliteEngine(url);
  }
  return engine;
}

/**
 * For tests only: point the app at a fresh database, either a SQLite address or something
 * that runs Postgres statements, so every statement can be checked on both.
 */
export function useDatabaseForTests(target: string | PostgresRunner): void {
  engine = typeof target === "string" ? sqliteEngine(target) : postgresEngine(target);
  ready = null;
}

/** Run a statement, creating the tables on first use. */
export async function query<Row = Record<string, unknown>>(sql: string, args: Value[] = []): Promise<Row[]> {
  // A local SQLite file can answer without real waiting, which would let Next.js treat the
  // result as something it may prerender. Account data must always be read at request time.
  await io();
  const db = connect();
  ready ??= db.prepare();
  try {
    await ready;
  } catch (error) {
    ready = null;
    throw error;
  }
  return (await db.run(sql, args)) as Row[];
}
