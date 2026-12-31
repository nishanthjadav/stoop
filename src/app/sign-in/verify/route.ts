// The address a sign-in link points to. A valid link starts a session and goes to the profile.

import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { signInWithToken } from "@/lib/auth";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  const signedIn = token ? await signInWithToken(token) : false;
  redirect(signedIn ? "/profile" : "/sign-in?problem=expired");
}
