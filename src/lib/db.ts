// Accounts, profiles and saved addresses.
//
// Uses libSQL: a plain SQLite file on your machine (DATABASE_URL defaults to file:./stoop.db),
// and a hosted Turso database once deployed (set DATABASE_URL to the libsql:// address and
// DATABASE_AUTH_TOKEN to its token). Vercel has no writable disk, so the file option is local only.

import "server-only";
import { io } from "next/cache";
import { createClient, type Client, type InValue } from "@libsql/client";

let client: Client | null = null;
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
];

function connect(): Client {
  client ??= createClient({
    url: process.env.DATABASE_URL || "file:./stoop.db",
    authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
  });
  return client;
}

/** Run a statement, creating the tables on first use. */
export async function query<Row = Record<string, unknown>>(sql: string, args: InValue[] = []): Promise<Row[]> {
  // A local SQLite file can answer without real waiting, which would let Next.js treat the
  // result as something it may prerender. Account data must always be read at request time.
  await io();
  const db = connect();
  ready ??= db.batch(SCHEMA, "write").then(() => undefined);
  try {
    await ready;
  } catch (error) {
    ready = null;
    throw error;
  }
  const result = await db.execute({ sql, args });
  return result.rows as unknown as Row[];
}
