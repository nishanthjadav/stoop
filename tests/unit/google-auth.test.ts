import { expect, test } from "vitest";
import { emailFromIdToken } from "@/lib/google-auth";

const NOW = 1_800_000_000_000;
const CLIENT = "stoop-client.apps.googleusercontent.com";

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part(claims)}.signature`;
}

const good = {
  iss: "https://accounts.google.com",
  aud: CLIENT,
  exp: NOW / 1000 + 600,
  email: "Renter@Example.com",
  email_verified: true,
};

test("a Google ID token for this app with a verified email yields that email", () => {
  expect(emailFromIdToken(token(good), CLIENT, NOW)).toBe("renter@example.com");
});

test("tokens from another issuer, for another app, expired, or unverified are refused", () => {
  expect(emailFromIdToken(token({ ...good, iss: "https://example.com" }), CLIENT, NOW)).toBeNull();
  expect(emailFromIdToken(token({ ...good, aud: "someone-else" }), CLIENT, NOW)).toBeNull();
  expect(emailFromIdToken(token({ ...good, exp: NOW / 1000 - 1 }), CLIENT, NOW)).toBeNull();
  expect(emailFromIdToken(token({ ...good, email_verified: false }), CLIENT, NOW)).toBeNull();
  expect(emailFromIdToken(token({ ...good, email: undefined }), CLIENT, NOW)).toBeNull();
  expect(emailFromIdToken("not-a-token", CLIENT, NOW)).toBeNull();
});
