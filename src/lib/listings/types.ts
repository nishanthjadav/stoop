// Real rental listings, from whichever listings service is connected (see ./index.ts).
// Safe for browser code: types only.

export interface Listing {
  id: string;
  /** Street address with any unit, as the listing gives it, without city or ZIP code. */
  address: string;
  /** The building's address and town, without the unit: what to look up for a Stoop report. */
  lookup: string;
  zip: string | null;
  lat: number | null;
  lng: number | null;
  /** Asking rent, dollars a month. */
  rent: number;
  /** 0 is a studio. Null when the listing does not say. */
  bedrooms: number | null;
  bathrooms: number | null;
  /** The day it was listed, as YYYY-MM-DD. */
  listed: string | null;
  daysOnMarket: number | null;
}

export interface ListingSearch {
  /** The middle of the area to search, and how far out to look. */
  lat: number;
  lng: number;
  radiusMiles: number;
  rentMax: number | null;
  /** 0 is a studio; 3 means three or more. */
  bedrooms: number;
}

export interface ListingResult {
  listings: Listing[];
  /** True when the service had more matches than were fetched, so counts are a minimum. */
  truncated: boolean;
  source: { name: string; url: string };
}

/** Matching listings from every connected service together. */
export interface ListingsFound {
  listings: Listing[];
  truncated: boolean;
  /** The services that answered. */
  sources: { name: string; url: string }[];
  /** Services that could not answer, each as a sentence to show. */
  problems: string[];
}

/** The listings that match a search in one area. */
export interface AreaListings {
  count: number;
  /** The lowest asking rent among them. */
  from: number;
  /** The cheapest few, for showing on the page. */
  sample: Listing[];
}
