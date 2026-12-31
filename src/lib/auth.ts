// Sign-in without a password, two ways: a single-use link sent by email, or Google
// (see google-auth.ts). Either way the result is a verified email, and a new email creates
// the account, so there is no separate sign-up.
//
// Only hashes of tokens and session ids are stored, so a copy of the database cannot be
// used to sign in as someone.

import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { query } from "./db";

const SESSION_COOKIE = "stoop_session";
/** Holds the one-time value that ties a return from Google to the browser that started it. */
export const GOOGLE_STATE_COOKIE = "stoop_google_state";
const SESSION_DAYS = 30;
const LINK_MINUTES = 15;

export interface User {
  id: string;
  email: string;
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export { normaliseEmail } from "./email";

/** Create a single-use sign-in token for an email and return it. */
export async function createLoginToken(email: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await query("DELETE FROM login_tokens WHERE expires_at < ?", [Date.now()]);
  await query("INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)", [
    hash(token),
    email,
    Date.now() + LINK_MINUTES * 60_000,
  ]);
  return token;
}

/** Exchange a sign-in token for a session. Returns false if the token is unknown, used or expired. */
export async function signInWithToken(token: string): Promise<boolean> {
  const rows = await query<{ email: string; expires_at: number }>(
    "DELETE FROM login_tokens WHERE token_hash = ? RETURNING email, expires_at",
    [hash(token)],
  );
  const row = rows[0];
  if (!row || Number(row.expires_at) < Date.now()) return false;
  await signInWithEmail(row.email);
  return true;
}

/**
 * Start a session for an email, creating the account if it is new. Only call this once
 * the email is proven to belong to whoever is asking: after a sign-in link or Google.
 */
export async function signInWithEmail(email: string): Promise<void> {
  await query("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", [
    randomUUID(),
    email,
    new Date().toISOString(),
  ]);
  const [user] = await query<{ id: string }>("SELECT id FROM users WHERE email = ?", [email]);

  const sessionId = randomBytes(32).toString("base64url");
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  await query("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)", [
    hash(sessionId),
    user.id,
    expires,
  ]);
  (await cookies()).set(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(expires),
  });
}

/** The signed-in user, or null. Reads the session cookie, so call it inside a Suspense boundary. */
export async function currentUser(): Promise<User | null> {
  const sessionId = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!sessionId) return null;
  const rows = await query<{ id: string; email: string; expires_at: number }>(
    `SELECT users.id AS id, users.email AS email, sessions.expires_at AS expires_at
       FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.id_hash = ?`,
    [hash(sessionId)],
  );
  const row = rows[0];
  if (!row || Number(row.expires_at) < Date.now()) return null;
  return { id: row.id, email: row.email };
}

export async function signOut(): Promise<void> {
  const store = await cookies();
  const sessionId = store.get(SESSION_COOKIE)?.value;
  if (sessionId) await query("DELETE FROM sessions WHERE id_hash = ?", [hash(sessionId)]);
  store.delete(SESSION_COOKIE);
}

export type Delivery = { sent: true } | { sent: false; devLink: string } | { sent: false; error: string };

/**
 * Deliver the sign-in link. With RESEND_API_KEY and EMAIL_FROM set it is emailed through
 * Resend. Without them, in development, the link is printed in the terminal and handed
 * back so the page can show it.
 */
export async function deliverLink(email: string, link: string): Promise<Delivery> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (key && from) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: email,
        subject: "Your Stoop sign-in link",
        text: `Open this link to sign in to Stoop. It works once and expires in ${LINK_MINUTES} minutes.\n\n${link}\n\nIf you didn't ask for it, ignore this email.`,
      }),
    });
    if (!response.ok) return { sent: false, error: "The sign-in email couldn't be sent. Try again in a minute." };
    return { sent: true };
  }
  if (process.env.NODE_ENV !== "production") {
    console.log(`\n[stoop] Sign-in link for ${email}:\n${link}\n`);
    return { sent: false, devLink: link };
  }
  return { sent: false, error: "Email sign-in isn't set up on this server yet." };
}
