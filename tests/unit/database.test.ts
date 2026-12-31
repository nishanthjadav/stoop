// Runs every statement the app sends to its database on both kinds it supports: SQLite
// (the local file, or Turso) and Postgres (Neon on Vercel). Postgres here is PGlite, the
// real engine running in-process, so nothing needs to be installed or started.

import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, test, vi } from "vitest";

// A stand-in for the browser's cookie jar, which sign-in writes to and reads from.
const jar = new Map<string, string>();
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ io: async () => {} }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));

const { createLoginToken, currentUser, signInWithToken, signOut } = await import("@/lib/auth");
const { DEFAULT_PROFILE } = await import("@/lib/constants");
const { useDatabaseForTests } = await import("@/lib/db");
const { remember, remembered, spendRequest } = await import("@/lib/listings");
const { getProfile, isSaved, listSaved, removeSaved, saveAddress, saveProfile } = await import("@/lib/profile");

const DATABASES: [string, () => void][] = [
  ["SQLite", () => useDatabaseForTests(":memory:")],
  [
    "Postgres",
    () => {
      const postgres = new PGlite();
      useDatabaseForTests({ query: (sql, args) => postgres.query(sql, args) });
    },
  ],
];

describe.each(DATABASES)("on %s", (_name, connect) => {
  beforeAll(() => {
    jar.clear();
    connect();
  });

  test("a sign-in link works once, creates the account, and signing out ends the session", async () => {
    expect(await currentUser()).toBeNull();
    const token = await createLoginToken("renter@example.com");
    expect(await signInWithToken(token)).toBe(true);
    const user = await currentUser();
    expect(user?.email).toBe("renter@example.com");
    // The same link cannot be used twice, and a made-up one is refused.
    expect(await signInWithToken(token)).toBe(false);
    expect(await signInWithToken("made-up")).toBe(false);
    // Signing in again with the same email reuses the account.
    expect(await signInWithToken(await createLoginToken("renter@example.com"))).toBe(true);
    expect((await currentUser())?.id).toBe(user?.id);
    await signOut();
    expect(await currentUser()).toBeNull();
  });

  test("a profile reads back exactly as saved, and saving again replaces it", async () => {
    await signInWithToken(await createLoginToken("renter@example.com"));
    const user = (await currentUser())!;
    expect(await getProfile(user.id)).toEqual(DEFAULT_PROFILE);
    const profile = {
      ...DEFAULT_PROFILE,
      officeCity: "sf" as const,
      officeAddress: "1390 Market Street",
      officeLat: 37.7766,
      officeLng: -122.4172,
      travelModes: ["transit" as const, "bike" as const],
      maxMinutes: 45,
      rentMin: 2000,
      rentMax: 4000,
      bedrooms: 0,
      stayMonths: 3,
      priorities: ["rent" as const, "noise" as const],
      alerts: true,
    };
    await saveProfile(user.id, profile);
    expect(await getProfile(user.id)).toEqual(profile);
    await saveProfile(user.id, { ...profile, alerts: false, rentMax: null });
    const again = await getProfile(user.id);
    expect(again.alerts).toBe(false);
    expect(again.rentMax).toBeNull();
  });

  test("saved addresses are listed, updated in place, found, and removed", async () => {
    const user = (await currentUser())!;
    const entry = {
      city: "nyc" as const,
      address: "350 5th Avenue, Manhattan",
      label: "350 5th Avenue",
      lat: 40.7484,
      lng: -73.9857,
      floor: 12,
      facing: "S" as const,
      askingRent: 4200,
      score: 81,
    };
    await saveAddress(user.id, entry);
    await saveAddress(user.id, { ...entry, score: 84, floor: null });
    const saved = await listSaved(user.id);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ ...entry, score: 84, floor: null });
    expect(await isSaved(user.id, "nyc", entry.address)).toBe(true);
    expect(await isSaved(user.id, "sf", entry.address)).toBe(false);
    await removeSaved(user.id, saved[0].id);
    expect(await listSaved(user.id)).toEqual([]);
  });

  test("the monthly request counter stops at its limit, and keeps some back when asked", async () => {
    await spendRequest("test-service", 3);
    await spendRequest("test-service", 3);
    // With one request kept back, the third is refused...
    await expect(spendRequest("test-service", 3, 1)).rejects.toThrow(/allowance/);
    // ...but is allowed without the hold-back, after which the limit is reached.
    await spendRequest("test-service", 3);
    await expect(spendRequest("test-service", 3)).rejects.toThrow(/allowance/);
    await expect(spendRequest("never-allowed", 0)).rejects.toThrow(/allowance/);
  });

  test("an answer from a paid service is remembered until it is too old", async () => {
    expect(await remembered("search|a", 60_000)).toBeNull();
    await remember("search|a", { listings: [{ id: "x", rent: 3100 }] });
    await remember("search|a", { listings: [{ id: "y", rent: 2900 }] });
    expect(await remembered("search|a", 60_000)).toEqual({ listings: [{ id: "y", rent: 2900 }] });
    expect(await remembered("search|a", -1)).toBeNull();
  });
});
