// Outside sites to search for listings in one area, with the search already filtered to
// the place, the rent limit, and the number of bedrooms where the site allows it. Stoop
// does not copy listings from these sites: their terms forbid it, so it sends people there.
//
// Sites are grouped by the kind of lease they carry, because someone staying three months
// needs different sites from someone signing for a year.
//
// Safe for browser code.

import { isShortStay } from "../constants";
import type { CityId } from "../types";

export interface LinkGroup {
  title: string;
  links: { label: string; url: string }[];
}

export interface LinkFilters {
  rentMax: number | null;
  /** 0 is a studio; 3 means three or more. */
  bedrooms: number;
  /** The shortest lease wanted, in months. */
  stayMonths: number;
}

interface Place {
  city: CityId;
  zip: string;
}

const CRAIGSLIST_SITE: Record<CityId, string> = {
  nyc: "newyork",
  sf: "sfbay",
  chicago: "chicago",
  boston: "boston",
  philly: "philadelphia",
  pittsburgh: "pittsburgh",
};

/** Craigslist. `category` is "apa" for apartments or "sub" for sublets and temporary housing. */
function craigslist(place: Place, filters: LinkFilters, category: "apa" | "sub"): string {
  const query = new URLSearchParams({ postal: place.zip, search_distance: "1" });
  if (filters.rentMax) query.set("max_price", String(filters.rentMax));
  query.set("min_bedrooms", String(filters.bedrooms));
  if (filters.bedrooms < 3) query.set("max_bedrooms", String(filters.bedrooms));
  return `https://${CRAIGSLIST_SITE[place.city]}.craigslist.org/search/${category}?${query}`;
}

function standardLeases(place: Place, filters: LinkFilters): LinkGroup["links"] {
  return [
    { label: "Zillow", url: `https://www.zillow.com/homes/for_rent/${place.zip}_rb/` },
    { label: "Craigslist", url: craigslist(place, filters, "apa") },
  ];
}

function shortStays(place: Place, filters: LinkFilters): LinkGroup["links"] {
  return [{ label: "Craigslist sublets", url: craigslist(place, filters, "sub") }];
}

/** The sites to try for one area, most relevant group first. */
export function listingLinks(city: CityId, area: { zip: string; name: string }, filters: LinkFilters): LinkGroup[] {
  const place = { city, zip: area.zip };
  const standard = { title: "Listings", links: standardLeases(place, filters) };
  if (!isShortStay(filters.stayMonths)) return [standard];
  return [
    { title: "Short stays", links: shortStays(place, filters) },
    { title: "Year leases", links: standard.links },
  ];
}
