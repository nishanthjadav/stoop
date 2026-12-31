// Outside sites to search for listings in one area, with the search already filtered to
// the place, the rent limit, and the number of bedrooms where the site allows it. Stoop
// does not copy listings from these sites: their terms forbid it, so it sends people there.
//
// Sites are grouped by the kind of lease they carry, because someone staying three months
// needs different sites from someone signing for a year.
//
// Each site's format was loaded in a browser on 2026-12-30 and seen to apply its filters
// for at least one place, usually a one-bedroom under $4,000. Zillow, StreetEasy, HotPads,
// and Trulia allowed only one automated visit each, so their studio encodings could not be
// confirmed: those links leave the bedroom filter off for studios, which makes them
// broader than asked but never broken. Other limits are noted on each function.
//
// Safe for browser code.

import { CITIES } from "../cities/meta";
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
  /** "new-york-ny" */
  slug: string;
  /** "ny" */
  st: string;
}

type Link = LinkGroup["links"][number];

const CRAIGSLIST_SITE: Record<CityId, string> = {
  nyc: "newyork",
  sf: "sfbay",
  chicago: "chicago",
  boston: "boston",
  philly: "philadelphia",
  pittsburgh: "pittsburgh",
};

const dashed = (text: string) => text.toLowerCase().replace(/\s+/g, "-");
const day = (date: Date) => date.toISOString().slice(0, 10);

/** Craigslist. `category` is "apa" for apartments or "sub" for sublets and temporary housing. */
function craigslist(place: Place, filters: LinkFilters, category: "apa" | "sub"): string {
  const query = new URLSearchParams({ postal: place.zip, search_distance: "1" });
  if (filters.rentMax) query.set("max_price", String(filters.rentMax));
  query.set("min_bedrooms", String(filters.bedrooms));
  if (filters.bedrooms < 3) query.set("max_bedrooms", String(filters.bedrooms));
  return `https://${CRAIGSLIST_SITE[place.city]}.craigslist.org/search/${category}?${query}`;
}

/**
 * Zillow. Its filtered search needs the city's name in the path beside the ZIP code. That
 * is only certain where one name covers the whole city, so New York's other boroughs get
 * the plain ZIP-code search without filters. A studio filter was not confirmed, so studios
 * are filtered by rent only.
 */
function zillow(place: Place, filters: LinkFilters): string {
  const manhattan = /^10[0-2]/.test(place.zip);
  if (place.city === "nyc" && !manhattan) return `https://www.zillow.com/homes/for_rent/${place.zip}_rb/`;
  const filterState: Record<string, unknown> = {
    fr: { value: true },
    fsba: { value: false },
    fsbo: { value: false },
    nc: { value: false },
    cmsn: { value: false },
    auc: { value: false },
    fore: { value: false },
  };
  if (filters.rentMax) filterState.mp = { max: filters.rentMax };
  if (filters.bedrooms >= 3) filterState.beds = { min: 3 };
  else if (filters.bedrooms > 0) filterState.beds = { min: filters.bedrooms, max: filters.bedrooms };
  const state = { usersSearchTerm: place.zip, isListVisible: true, filterState };
  return `https://www.zillow.com/${place.slug}-${place.zip}/rentals/?searchQueryState=${encodeURIComponent(JSON.stringify(state))}`;
}

/** StreetEasy, New York only. Filters are joined with "|". Studios are filtered by rent only. */
function streetEasy(place: Place, filters: LinkFilters): string {
  const parts: string[] = [];
  if (filters.rentMax) parts.push(`price:-${filters.rentMax}`);
  if (filters.bedrooms > 0) parts.push(`beds:${filters.bedrooms}`);
  parts.push(`zip:${place.zip}`);
  return `https://streeteasy.com/for-rent/nyc/${parts.join("%7C")}`;
}

/** Apartments.com. The order of the path segments matters: size, then rent, then short-term. */
function apartmentsCom(place: Place, filters: LinkFilters, shortTerm: boolean): string {
  const size = filters.bedrooms === 0 ? "studios" : `${filters.bedrooms}-bedrooms`;
  const rent = filters.rentMax ? `-under-${filters.rentMax}` : "";
  return `https://www.apartments.com/${place.slug}-${place.zip}/${size}${rent}/${shortTerm ? "short-term/" : ""}`;
}

function zumper(place: Place, filters: LinkFilters, shortTerm: boolean): string {
  const size = filters.bedrooms === 0 ? "studios" : `${filters.bedrooms}-beds`;
  const rent = filters.rentMax ? `/under-${filters.rentMax}` : "";
  return `https://www.zumper.com/apartments-for-rent/${place.slug}/${place.zip}/${size}${rent}${shortTerm ? "/short-term" : ""}`;
}

/** HotPads. Studios are filtered by rent only. */
function hotPads(place: Place, filters: LinkFilters): string {
  const query = new URLSearchParams();
  if (filters.bedrooms > 0) query.set("beds", String(filters.bedrooms));
  if (filters.rentMax) query.set("price", `0-${filters.rentMax}`);
  const suffix = query.size ? `?${query}` : "";
  return `https://hotpads.com/${place.zip}/apartments-for-rent${suffix}`;
}

/** Trulia. Studios are filtered by rent only. */
function trulia(place: Place, filters: LinkFilters): string {
  const beds = filters.bedrooms > 0 ? `${filters.bedrooms}_beds/` : "";
  const rent = filters.rentMax ? `0-${filters.rentMax}_price/` : "";
  return `https://www.trulia.com/for_rent/${place.zip}_zip/${beds}${rent}`;
}

// Leasebreak lists sublets and lease takeovers by lease length. It searches by its own
// neighborhood numbers, not ZIP codes, so the link covers the whole city.
const LEASEBREAK_MARKET: Partial<Record<CityId, number>> = { nyc: 1, boston: 5, chicago: 6 };

function leasebreak(place: Place, filters: LinkFilters): string | null {
  const market = LEASEBREAK_MARKET[place.city];
  if (!market) return null;
  // Sizes are 1 for studios, 2 for at least one bedroom, 3 for at least two.
  const size = Math.min(3, filters.bedrooms + 1);
  const rent = filters.rentMax ? `&asm[maxPrice]=${filters.rentMax}` : "";
  return (
    `https://www.leasebreak.com/advanced-search?asm[minPrice]=0${rent}&asm[apartmentSizeId]=${size}` +
    `&asm[privateRoom]=entire&asm[show12mo]=No&asm[state]=${market}`
  );
}

/** Furnished Finder: month-to-month furnished homes, searched across the whole city. */
function furnishedFinder(place: Place, filters: LinkFilters, moveIn: Date): string {
  const query = new URLSearchParams({ moveDate: JSON.stringify({ in: day(moveIn) }) });
  if (filters.rentMax) query.set("budget", JSON.stringify({ max: filters.rentMax }));
  // The site's own number for a studio is 9.
  const bedroomCount = filters.bedrooms === 0 ? 9 : filters.bedrooms;
  query.set("filters", JSON.stringify({ bedroomCount, exactMatchBedroom: filters.bedrooms < 3 }));
  return `https://www.furnishedfinder.com/housing/us--${place.st}--${dashed(CITIES[place.city].name)}?${query}`;
}

/** Airbnb's monthly stays, priced by the month. It has no studio filter. */
function airbnb(place: Place, filters: LinkFilters, moveIn: Date): string {
  const moveOut = new Date(moveIn);
  moveOut.setUTCMonth(moveOut.getUTCMonth() + filters.stayMonths);
  const query = new URLSearchParams({
    date_picker_type: "monthly_stay",
    monthly_start_date: day(moveIn),
    monthly_length: String(filters.stayMonths),
    monthly_end_date: day(moveOut),
  });
  if (filters.rentMax) {
    query.set("price_filter_input_type", "1");
    query.set("price_max", String(filters.rentMax));
  }
  if (filters.bedrooms > 0) query.set("min_bedrooms", String(filters.bedrooms));
  query.append("room_types[]", "Entire home/apt");
  const meta = CITIES[place.city];
  const where = `${place.zip}--${meta.name.replace(/\s+/g, "-")}--${meta.state}`;
  return `https://www.airbnb.com/s/${where}/homes?${query}`;
}

// Blueground: furnished apartments by the month. Only the New York page was loaded; the
// other names are the ones its own site links to. Prices need dates, so there is no rent filter.
const BLUEGROUND_CITY: Partial<Record<CityId, string>> = {
  nyc: "new-york",
  sf: "san-francisco-bay-area",
  chicago: "chicago",
  boston: "boston",
};

function blueground(place: Place, filters: LinkFilters): string | null {
  const city = BLUEGROUND_CITY[place.city];
  if (!city) return null;
  const size = filters.bedrooms > 0 ? `/f/bedrooms_${filters.bedrooms}` : "";
  return `https://www.theblueground.com/furnished-apartments-${city}-usa${size}`;
}

function standardLeases(place: Place, filters: LinkFilters): Link[] {
  const links: Link[] = [];
  if (place.city === "nyc") links.push({ label: "StreetEasy", url: streetEasy(place, filters) });
  links.push(
    { label: "Zillow", url: zillow(place, filters) },
    { label: "Apartments.com", url: apartmentsCom(place, filters, false) },
    { label: "Zumper", url: zumper(place, filters, false) },
    { label: "HotPads", url: hotPads(place, filters) },
    { label: "Trulia", url: trulia(place, filters) },
    { label: "Craigslist", url: craigslist(place, filters, "apa") },
  );
  return links;
}

function shortStays(place: Place, filters: LinkFilters, moveIn: Date): Link[] {
  const links: Link[] = [];
  const add = (label: string, url: string | null) => {
    if (url) links.push({ label, url });
  };
  add("Leasebreak", leasebreak(place, filters));
  add("Craigslist sublets", craigslist(place, filters, "sub"));
  add("Furnished Finder", furnishedFinder(place, filters, moveIn));
  add("Airbnb monthly", airbnb(place, filters, moveIn));
  add("Zumper short-term", zumper(place, filters, true));
  add("Apartments.com short-term", apartmentsCom(place, filters, true));
  if (place.city === "nyc") {
    // June Homes has no rent filter in its address.
    add(
      "June Homes",
      `https://junehomes.com/residences/new-york-city-ny?hometype=entire_apartment&bedrooms=${filters.bedrooms}`,
    );
  }
  add("Blueground", blueground(place, filters));
  return links;
}

/**
 * Public portals for below-market homes. New York, San Francisco, and Boston run lotteries
 * with no filters in the address; the other three use a housing locator that takes a ZIP code.
 */
function affordable(place: Place): Link[] {
  const locator = (cityId: number, channel: string) =>
    `https://www.myhousingsearch.com/dbh/SearchHousingSubmit.html?city_id=${cityId}&ch=${channel}&type=rental&zipcode=${place.zip}`;
  switch (place.city) {
    case "nyc":
      return [{ label: "NYC Housing Connect", url: "https://housingconnect.nyc.gov/PublicWeb/search-lotteries" }];
    case "sf":
      return [{ label: "DAHLIA", url: "https://housing.sfgov.org/listings/for-rent" }];
    case "boston":
      return [{ label: "Metrolist", url: "https://www.boston.gov/metrolist/search" }];
    case "chicago":
      return [{ label: "Chicago housing locator", url: locator(43730, "CHI") }];
    case "philly":
      return [{ label: "PA Housing Search", url: locator(54852, "PA") }];
    case "pittsburgh":
      return [{ label: "PA Housing Search", url: locator(53686, "PA") }];
  }
}

/**
 * The sites to try for one area, most relevant group first. `today` sets the move-in date
 * short-stay sites need: the first of next month.
 */
export function listingLinks(city: CityId, area: { zip: string }, filters: LinkFilters, today: Date): LinkGroup[] {
  const meta = CITIES[city];
  const st = meta.state.toLowerCase();
  const place: Place = { city, zip: area.zip, slug: `${dashed(meta.name)}-${st}`, st };
  const standard = standardLeases(place, filters);
  if (!isShortStay(filters.stayMonths)) {
    return [
      { title: "Listings", links: standard },
      { title: "Affordable housing", links: affordable(place) },
    ];
  }
  const moveIn = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  return [
    { title: "Short stays", links: shortStays(place, filters, moveIn) },
    { title: "Year leases", links: standard },
  ];
}
