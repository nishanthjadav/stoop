// Where Google sends the browser back to. A valid return starts a session and goes to
// the profile; anything else goes back to the sign-in page with a short explanation.

import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { GOOGLE_STATE_COOKIE, signInWithEmail } from "@/lib/auth";
import { emailFromGoogleCode } from "@/lib/google-auth";
import { siteOrigin } from "@/lib/origin";

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const store = await cookies();
  const expected = store.get(GOOGLE_STATE_COOKIE)?.value;
  store.delete({ name: GOOGLE_STATE_COOKIE, path: "/sign-in/google" });

  // The state must match the cookie set when this browser started, or the return is not ours.
  const state = params.get("state");
  const code = params.get("code");
  if (!expected || !state || !same(state, expected) || !code) redirect("/sign-in?problem=google");

  const email = await emailFromGoogleCode(await siteOrigin(), code);
  if (!email) redirect("/sign-in?problem=google");
  await signInWithEmail(email);
  redirect("/profile");
}
