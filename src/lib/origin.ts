// The site's own address, for links that leave the site and come back (sign-in emails,
// the Google sign-in redirect). APP_URL wins when set; otherwise it is read from the request.

import { headers } from "next/headers";

export async function siteOrigin(): Promise<string> {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "localhost:3000";
  const protocol = list.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${protocol}://${host}`;
}
