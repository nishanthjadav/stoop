// Rental listings from RentCast (https://developers.rentcast.io/reference/rental-listings-long-term).
//
// One request returns up to 500 active listings inside a circle, already filtered by rent
// and bedrooms. RentCast has standard leases only: no lease length, sublets, or furnished
// flag, and no link to the original listing, so each one is shown by its address.
//
// Written from RentCast's documentation and checked against its example responses. It has
// not been run against a live key.

import type { Listing, ListingResult, ListingSearch } from "./types";

// RENTCAST_API_URL points this at a stand-in server when testing without spending requests.
const ENDPOINT = process.env.RENTCAST_API_URL || "https://api.rentcast.io/v1/listings/rental/long-term";
const PAGE_SIZE = 500;
const SOURCE = { name: "RentCast", url: "https://www.rentcast.io" };

export class ListingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ListingsError";
  }
}

/** The query string for one page of a search. Ranges are `low:high`, with `*` for no limit. */
export function rentcastQuery(search: ListingSearch, offset = 0): string {
  const query = new URLSearchParams({
    latitude: String(search.lat),
    longitude: String(search.lng),
    radius: String(Math.min(100, search.radiusMiles)),
    status: "Active",
    // Three means three or more.
    bedrooms: search.bedrooms >= 3 ? "3:*" : String(search.bedrooms),
    limit: String(PAGE_SIZE),
    offset: String(offset),
  });
  if (search.rentMax) query.set("price", `*:${search.rentMax}`);
  return query.toString();
}

interface RawListing {
  id?: string;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  zipCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  price?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  listedDate?: string | null;
  daysOnMarket?: number | null;
}

/** One RentCast record as a Stoop listing, or null if it lacks an address or a rent. */
export function toListing(raw: RawListing): Listing | null {
  if (!raw.id || !raw.addressLine1 || typeof raw.price !== "number" || raw.price <= 0) return null;
  return {
    id: raw.id,
    address: raw.addressLine2 ? `${raw.addressLine1}, ${raw.addressLine2}` : raw.addressLine1,
    // The building's address and town, which is what a Stoop report is looked up by.
    lookup: raw.city ? `${raw.addressLine1}, ${raw.city}` : raw.addressLine1,
    zip: raw.zipCode ?? null,
    lat: raw.latitude ?? null,
    lng: raw.longitude ?? null,
    rent: Math.round(raw.price),
    bedrooms: raw.bedrooms ?? null,
    bathrooms: raw.bathrooms ?? null,
    listed: raw.listedDate ? raw.listedDate.slice(0, 10) : null,
    daysOnMarket: raw.daysOnMarket ?? null,
  };
}

/**
 * Search RentCast. `beforeRequest` runs before each page is asked for and may throw to stop:
 * every answered request counts against a monthly allowance, and RentCast bills for requests
 * past it instead of refusing them.
 */
export async function rentcastSearch(
  search: ListingSearch,
  pages: number,
  beforeRequest: () => Promise<void>,
): Promise<ListingResult> {
  const key = process.env.RENTCAST_API_KEY;
  if (!key) throw new ListingsError("RENTCAST_API_KEY is not set");
  const listings: Listing[] = [];
  let truncated = false;

  for (let page = 0; page < pages; page++) {
    await beforeRequest();
    const response = await fetch(`${ENDPOINT}?${rentcastQuery(search, page * PAGE_SIZE)}`, {
      headers: { "X-Api-Key": key, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    // RentCast answers 404 when nothing matches.
    if (response.status === 404) break;
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
      throw new ListingsError(`RentCast returned ${response.status}: ${body?.message ?? body?.error ?? "no detail"}`);
    }
    const rows = (await response.json()) as RawListing[];
    if (!Array.isArray(rows)) throw new ListingsError("RentCast returned something that is not a list");
    for (const row of rows) {
      const listing = toListing(row);
      if (listing) listings.push(listing);
    }
    // A full page means there may be more.
    if (rows.length < PAGE_SIZE) break;
    truncated = page === pages - 1;
  }
  return { listings, truncated, source: SOURCE };
}

// ---------------------------------------------------------------------------------------
// Market statistics: what homes of each size are listed for in one ZIP code.
// https://developers.rentcast.io/reference/market-statistics

const MARKET_ENDPOINT = process.env.RENTCAST_MARKET_URL || "https://api.rentcast.io/v1/markets";

export interface MarketRents {
  zip: string;
  /** The day RentCast last worked the figures out, as YYYY-MM-DD. */
  updated: string | null;
  /** Median asking rent and the number of listings behind it, per bedroom count (0 is a studio). */
  byBedroom: { bedrooms: number; median: number; listings: number }[];
  source: { name: string; url: string };
}

interface RawMarket {
  rentalData?: {
    lastUpdatedDate?: string | null;
    dataByBedrooms?: { bedrooms?: number | null; medianRent?: number | null; totalListings?: number | null }[];
  };
}

/** RentCast's answer for one ZIP code as Stoop's shape. A ZIP code with no figures has an empty list. */
export function toMarketRents(zip: string, raw: RawMarket): MarketRents {
  const rows = raw.rentalData?.dataByBedrooms ?? [];
  return {
    zip,
    updated: raw.rentalData?.lastUpdatedDate ? raw.rentalData.lastUpdatedDate.slice(0, 10) : null,
    byBedroom: rows
      .filter(
        (row): row is { bedrooms: number; medianRent: number; totalListings?: number | null } =>
          typeof row.bedrooms === "number" && typeof row.medianRent === "number" && row.medianRent > 0,
      )
      .map((row) => ({ bedrooms: row.bedrooms, median: Math.round(row.medianRent), listings: row.totalListings ?? 0 }))
      .sort((a, b) => a.bedrooms - b.bedrooms),
    source: SOURCE,
  };
}

/** Median asking rents by bedroom count for a ZIP code. One request. */
export async function rentcastMarket(zip: string, beforeRequest: () => Promise<void>): Promise<MarketRents> {
  const key = process.env.RENTCAST_API_KEY;
  if (!key) throw new ListingsError("RENTCAST_API_KEY is not set");
  await beforeRequest();
  const query = new URLSearchParams({ zipCode: zip, dataType: "Rental", historyRange: "1" });
  const response = await fetch(`${MARKET_ENDPOINT}?${query}`, {
    headers: { "X-Api-Key": key, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) return toMarketRents(zip, {});
  if (!response.ok) throw new ListingsError(`RentCast returned ${response.status} for market figures`);
  return toMarketRents(zip, (await response.json()) as RawMarket);
}
