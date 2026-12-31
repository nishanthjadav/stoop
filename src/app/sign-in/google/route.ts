// Starts "Continue with Google": remembers a one-time value in a cookie and sends the
// browser to Google. The callback route checks the value came back unchanged.

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { GOOGLE_STATE_COOKIE } from "@/lib/auth";
import { googleAuthUrl, googleConfigured } from "@/lib/google-auth";
import { siteOrigin } from "@/lib/origin";

export async function GET() {
  // Each visit needs its own one-time value, so this must run per request, never at build time.
  await connection();
  if (!googleConfigured()) redirect("/sign-in?problem=google-setup");
  const state = randomBytes(32).toString("base64url");
  (await cookies()).set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/sign-in/google",
    maxAge: 600,
  });
  redirect(googleAuthUrl(await siteOrigin(), state));
}
