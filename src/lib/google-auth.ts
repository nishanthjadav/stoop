// Sign in with Google (OAuth 2.0 authorization-code flow, OpenID Connect).
//
// 1. /sign-in/google sends the browser to Google with a one-time `state` value.
// 2. Google sends it back to /sign-in/google/callback with a code.
// 3. The code is exchanged, server to server, for an ID token that names the email.
//
// Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see the README). Only the email is
// asked for; Stoop stores nothing else from the Google account.

import { normaliseEmail } from "./email";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export const GOOGLE_CALLBACK_PATH = "/sign-in/google/callback";

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/** Where to send the browser to start signing in. */
export function googleAuthUrl(origin: string, state: string): string {
  const query = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: origin + GOOGLE_CALLBACK_PATH,
    response_type: "code",
    scope: "openid email",
    state,
    prompt: "select_account",
  });
  return `${AUTH_URL}?${query}`;
}

/**
 * The verified email inside a Google ID token, or null if the token is not one this site
 * should accept: issued by someone else, for another app, expired, or for an unverified email.
 *
 * The signature is not checked here because the token is only ever read straight from
 * Google's token endpoint over HTTPS, which Google documents as sufficient. Do not use
 * this on a token that arrived any other way.
 */
export function emailFromIdToken(idToken: string, clientId: string, nowMs: number): string | null {
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof claims.iss !== "string" || !ISSUERS.has(claims.iss)) return null;
  if (claims.aud !== clientId) return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < nowMs) return null;
  if (claims.email_verified !== true && claims.email_verified !== "true") return null;
  return typeof claims.email === "string" ? normaliseEmail(claims.email) : null;
}

/** Exchange the code Google sent back for the signed-in person's email. Null if anything is off. */
export async function emailFromGoogleCode(origin: string, code: string): Promise<string | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  try {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: origin + GOOGLE_CALLBACK_PATH,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { id_token?: string };
    return data.id_token ? emailFromIdToken(data.id_token, clientId, Date.now()) : null;
  } catch {
    return null;
  }
}
