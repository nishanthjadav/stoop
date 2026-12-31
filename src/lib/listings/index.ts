// Real rental listings for Explore. One service is supported: RentCast, switched on by
// RENTCAST_API_KEY. Without the key Explore works from typical rents and links out to
// listing sites instead (see ./links.ts).
//
// RentCast bills for requests past the plan's monthly allowance instead of refusing them,
// so two things here protect the bill:
//   - Answers are kept in the database for a day, so a repeated search, a restart, or
//     another server instance does not ask again.
//   - A monthly counter in the database stops asking once RENTCAST_MONTHLY_LIMIT requests
//     (50 by default, the free plan's allowance) have been made. Explore then falls back to
//     typical rents until the next month.
//
// To add another service, write a function with the same shape as `rentcastSearch` and
// choose between them here.

import "server-only";
import { query } from "../db";
import { ListingsError, rentcastSearch } from "./rentcast";
import type { ListingResult, ListingSearch } from "./types";

const DAY_MS = 86_400_000;
const SERVICE = "rentcast";

export function listingsEnabled(): boolean {
  return Boolean(process.env.RENTCAST_API_KEY);
}

function wholeNumberSetting(name: string, fallback: number, max: number): number {
  const value = Math.round(Number(process.env[name]));
  return Number.isFinite(value) && value >= 0 ? Math.min(value, max) : fallback;
}

/** Count one request against this month's allowance, or throw if the allowance is used up. */
async function spendOneRequest(): Promise<void> {
  const limit = wholeNumberSetting("RENTCAST_MONTHLY_LIMIT", 50, 1_000_000);
  const month = new Date().toISOString().slice(0, 7);
  // One statement, so two searches at once cannot both take the last request.
  const rows = await query(
    `INSERT INTO api_usage (service, month, calls) SELECT ?, ?, 1 WHERE ? > 0
       ON CONFLICT (service, month) DO UPDATE SET calls = calls + 1 WHERE calls < ?
       RETURNING calls`,
    [SERVICE, month, limit, limit],
  );
  if (rows.length === 0) {
    throw new ListingsError(`This month's allowance of ${limit} listing requests is used up`);
  }
}

/** How many listing requests have been made this month, and the limit. */
export async function listingsUsage(): Promise<{ used: number; limit: number }> {
  const month = new Date().toISOString().slice(0, 7);
  const [row] = await query<{ calls: number }>("SELECT calls FROM api_usage WHERE service = ? AND month = ?", [
    SERVICE,
    month,
  ]);
  return { used: Number(row?.calls ?? 0), limit: wholeNumberSetting("RENTCAST_MONTHLY_LIMIT", 50, 1_000_000) };
}

/**
 * Listings that match a search: from the day's stored answer when there is one, otherwise
 * from the service. Throws if the service fails or the monthly allowance is used up.
 */
export async function searchListings(search: ListingSearch): Promise<ListingResult> {
  const key = JSON.stringify([SERVICE, search.lat, search.lng, search.radiusMiles, search.rentMax, search.bedrooms]);
  const [stored] = await query<{ payload: string; fetched_at: number }>(
    "SELECT payload, fetched_at FROM listing_cache WHERE key = ?",
    [key],
  );
  if (stored && Number(stored.fetched_at) > Date.now() - DAY_MS) {
    return JSON.parse(stored.payload) as ListingResult;
  }

  // One page is 500 listings and one request. More pages cost more of the allowance.
  const pages = Math.max(1, wholeNumberSetting("RENTCAST_PAGES", 1, 10));
  const result = await rentcastSearch(search, pages, spendOneRequest);
  await query("DELETE FROM listing_cache WHERE fetched_at < ?", [Date.now() - 7 * DAY_MS]);
  await query(
    `INSERT INTO listing_cache (key, fetched_at, payload) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET fetched_at = excluded.fetched_at, payload = excluded.payload`,
    [key, Date.now(), JSON.stringify(result)],
  );
  return result;
}
