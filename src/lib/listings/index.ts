// Real rental listings for Explore, from whichever listings services have a key set (see
// PROVIDERS below). Without any, Explore works from typical rents and links out to listing
// sites instead (see ./links.ts).
//
// These services meter requests, and RentCast bills for requests past the plan's monthly
// allowance instead of refusing them. Two things here protect the bill:
//   - Answers are kept in the database for a day, so a repeated search, a restart, or
//     another server instance does not ask again.
//   - A monthly counter in the database stops asking a service once its limit is reached
//     (the free plan's allowance by default). Explore then carries on without it until the
//     next month.
//
// To add a service, write a search function with the same shape as `rentcastSearch` and add
// it to PROVIDERS.

import "server-only";
import { query } from "../db";
import { ListingsError, rentcastSearch } from "./rentcast";
import type { Listing, ListingResult, ListingSearch, ListingsFound } from "./types";

const DAY_MS = 86_400_000;

function wholeNumberSetting(name: string, fallback: number, max: number): number {
  const raw = process.env[name];
  const value = Math.round(Number(raw));
  return raw && Number.isFinite(value) && value >= 0 ? Math.min(value, max) : fallback;
}

interface Provider {
  /** Short name used in the database. */
  id: string;
  /** What to call it when telling someone it is unavailable. */
  name: string;
  enabled: () => boolean;
  /** The most requests to make in a calendar month. */
  monthlyLimit: () => number;
  search: (search: ListingSearch, beforeRequest: () => Promise<void>) => Promise<ListingResult>;
}

const PROVIDERS: Provider[] = [
  {
    id: "rentcast",
    name: "RentCast",
    enabled: () => Boolean(process.env.RENTCAST_API_KEY),
    // 50 is the free plan's allowance.
    monthlyLimit: () => wholeNumberSetting("RENTCAST_MONTHLY_LIMIT", 50, 1_000_000),
    // One page is 500 listings and one request. More pages cost more of the allowance.
    search: (search, beforeRequest) =>
      rentcastSearch(search, Math.max(1, wholeNumberSetting("RENTCAST_PAGES", 1, 10)), beforeRequest),
  },
];

export function listingsEnabled(): boolean {
  return PROVIDERS.some((provider) => provider.enabled());
}

/**
 * Count one request against a service's allowance for this month, or throw if it is used
 * up. `keepBack` leaves that many requests for more important uses.
 */
export async function spendRequest(service: string, limit: number, keepBack = 0): Promise<void> {
  const ceiling = limit - keepBack;
  const month = new Date().toISOString().slice(0, 7);
  // One statement, so two searches at once cannot both take the last request.
  const rows = await query(
    `INSERT INTO api_usage (service, month, calls)
       SELECT CAST(? AS TEXT), CAST(? AS TEXT), 1 WHERE CAST(? AS INTEGER) > 0
       ON CONFLICT (service, month) DO UPDATE SET calls = api_usage.calls + 1 WHERE api_usage.calls < ?
       RETURNING calls`,
    [service, month, ceiling, ceiling],
  );
  if (rows.length === 0) throw new ListingsError(`This month's allowance of ${limit} requests is used up`);
}

/** Something remembered from a paid service, or null if it is missing or older than `maxAgeMs`. */
export async function remembered<T>(key: string, maxAgeMs: number): Promise<T | null> {
  const [stored] = await query<{ payload: string; fetched_at: number }>(
    "SELECT payload, fetched_at FROM listing_cache WHERE key = ?",
    [key],
  );
  if (!stored || Number(stored.fetched_at) <= Date.now() - maxAgeMs) return null;
  return JSON.parse(stored.payload) as T;
}

export async function remember(key: string, value: unknown): Promise<void> {
  // Anything not refreshed in two months is no longer being asked for.
  await query("DELETE FROM listing_cache WHERE fetched_at < ?", [Date.now() - 60 * DAY_MS]);
  await query(
    `INSERT INTO listing_cache (key, fetched_at, payload) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET fetched_at = excluded.fetched_at, payload = excluded.payload`,
    [key, Date.now(), JSON.stringify(value)],
  );
}

async function searchOne(provider: Provider, search: ListingSearch): Promise<ListingResult> {
  const key = JSON.stringify([
    provider.id,
    search.lat,
    search.lng,
    search.radiusMiles,
    search.rentMax,
    search.bedrooms,
  ]);
  const stored = await remembered<ListingResult>(key, DAY_MS);
  if (stored) return stored;
  const result = await provider.search(search, () => spendRequest(provider.id, provider.monthlyLimit()));
  await remember(key, result);
  return result;
}

/**
 * Listings that match a search, from every connected service, with the same home listed by
 * two services counted once. A service that fails or has used up its month is skipped and
 * named in `problems`; the rest still answer.
 */
export async function searchListings(search: ListingSearch): Promise<ListingsFound> {
  const providers = PROVIDERS.filter((provider) => provider.enabled());
  const settled = await Promise.allSettled(providers.map((provider) => searchOne(provider, search)));

  const found: ListingsFound = { listings: [], truncated: false, sources: [], problems: [] };
  const seen = new Set<string>();
  settled.forEach((outcome, index) => {
    const provider = providers[index];
    if (outcome.status === "rejected") {
      const message = (outcome.reason as Error).message;
      console.error(`[stoop] ${provider.name} listings failed:`, message);
      found.problems.push(
        outcome.reason instanceof ListingsError && /allowance/.test(message)
          ? `This month's ${provider.name} lookups are used up.`
          : `${provider.name} could not be reached just now.`,
      );
      return;
    }
    found.sources.push(outcome.value.source);
    found.truncated ||= outcome.value.truncated;
    for (const listing of outcome.value.listings) {
      const key = sameHomeKey(listing);
      if (seen.has(key)) continue;
      seen.add(key);
      found.listings.push(listing);
    }
  });
  return found;
}

/** Two services describing one home agree on its address and rent, give or take spelling. */
function sameHomeKey(listing: Listing): string {
  return `${listing.address.toLowerCase().replace(/[^a-z0-9]/g, "")}|${listing.rent}`;
}
