// Income-restricted homes that are taking applications now: affordable housing lotteries, open
// waitlists, and first-come rentals, from each city's own housing portal. All free, no key.
// Every home here has an income limit, so show them apart from market listings.
//
//   New York       NYC Housing Connect (housingconnect.nyc.gov). The search the site itself runs:
//                  one POST returns every lottery open now, with rents, unit counts, and each
//                  building's address, ZIP code, and coordinates.
//   San Francisco  DAHLIA (housing.sfgov.org). One GET returns every published rental listing,
//                  open or closed, with its deadline, ZIP code, and rents. No coordinates.
//   Boston         Metrolist (boston.gov/metrolist). One GET returns every listing in Greater
//                  Boston; only the ones in the city itself are kept. It gives a street address as
//                  someone typed it and no ZIP code or coordinates, so a second request sends the
//                  addresses to the US Census batch geocoder.
//   Chicago, Philadelphia, and Pittsburgh: no public source lists what is open now. Chicago's
//                  "Affordable Rental Housing Developments" (s6ha-ppgi) is a list of buildings,
//                  not of vacancies, and the other two publish nothing comparable.
//
// Limits worth knowing:
//   - None of the three is a documented API. They are the JSON the portals' own pages load, so a
//     redesign can change or remove them without notice.
//   - NYC Open Data also publishes Housing Connect lotteries (vy5i-a666 by lottery, nibs-na6y by
//     building), but it is rebuilt once a month and has no rents: on the day this was written it
//     held 2 of the 31 lotteries that were open. It is not used.
//   - Housing Connect leaves out "mini lotteries" (re-rentals offered to people already
//     registered) and reports a rent of 0 where the rent is a share of income.
//   - A Boston address the geocoder cannot place, or finds in two neighbourhoods at once, keeps
//     its listing but has no ZIP code or coordinates.

import { CITIES } from "../cities/meta";
import { HOURS, UpstreamError, getJson, memo } from "../sources/http";
import { zipAreas } from "../sources/rent";
import type { CityId, Source } from "../types";
import { num, titleCase } from "../util";

export interface AffordableListing {
  id: string;
  city: CityId;
  name: string;
  /** Street address of the building (the first one, for a lottery across several), without city or ZIP code. */
  address: string | null;
  zip: string | null;
  lat: number | null;
  lng: number | null;
  /** Lowest and highest monthly rent across its units, when published. */
  rentFrom: number | null;
  rentTo: number | null;
  /** Bedroom counts offered (0 is a studio), when published. */
  bedrooms: number[];
  units: number | null;
  /** "lottery", "first come", or a waitlist that is taking names for future vacancies. */
  kind: "lottery" | "first-come" | "waitlist";
  /** Last day to apply, YYYY-MM-DD, when there is one. */
  applyBy: string | null;
  url: string;
  source: Source;
}

const USER_AGENT = "stoop/0.1 (address report)";

/** The calendar date in a city at a moment, as YYYY-MM-DD. */
export function dateIn(city: CityId, at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: CITIES[city].timeZone }).format(at);
}

/**
 * One line of text as published, with stray spacing removed and a phrase in ALL CAPITALS made
 * readable. A single word in capitals is left alone: it is usually a name, like "NOBO".
 */
function tidy(text: string): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  return trimmed.includes(" ") && trimmed === trimmed.toUpperCase() ? titleCase(trimmed) : trimmed;
}

function range(values: number[]): { rentFrom: number | null; rentTo: number | null } {
  if (values.length === 0) return { rentFrom: null, rentTo: null };
  return { rentFrom: Math.min(...values), rentTo: Math.max(...values) };
}

function sortedUnique(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

/** Soonest deadline first; listings with no deadline last. */
function byDeadline(a: AffordableListing, b: AffordableListing): number {
  return (a.applyBy ?? "9999").localeCompare(b.applyBy ?? "9999");
}

/** True when a listing's last day to apply has not passed. `today` is the date in the listing's city. */
export function stillOpen(listing: AffordableListing, today: string): boolean {
  return listing.applyBy === null || listing.applyBy >= today;
}

// ---------------------------------------------------------------------------------------------
// New York: Housing Connect

const HOUSING_CONNECT_API = "https://a806-housingconnectapi.nyc.gov/HPDPublicAPI/api/Lottery/SearchLotteries";
const HOUSING_CONNECT: Source = {
  name: "NYC Housing Connect",
  url: "https://housingconnect.nyc.gov/PublicWeb/search-lotteries",
};

// The site's own search with nothing chosen. The service answers 500 if the lists are left out.
const HOUSING_CONNECT_SEARCH = {
  UnitTypes: [],
  NearbyPlaces: [],
  NearbySubways: [],
  Amenities: [],
  Boroughs: [],
  Neighborhoods: [],
  Income: "",
  // 2 is rentals. The answer carries rentals and sales separately either way.
  HouseholdType: 2,
  OwnerTypes: [],
  PreferanceTypes: [],
  LotteryTypes: [],
};

/** One building in a lottery. */
export interface HousingConnectMarker {
  address: string | null;
  zip: string | null;
  lat: string | null;
  lng: string | null;
}

/** A lottery as Housing Connect's search returns it (the fields used here). */
export interface HousingConnectLottery {
  lotteryId: number;
  lotteryName: string;
  /** Monthly rents across the units, comma separated: "1656,1894". "0" where rent is a share of income. */
  rents: string | null;
  /** The last day to apply, in New York time: "2026-12-30T00:00:00". */
  lotteryEndDate: string | null;
  markers: HousingConnectMarker[] | null;
  studios: number | null;
  oneBR: number | null;
  twoBR: number | null;
  threeBR: number | null;
  fourBR: number | null;
  fiveBR: number | null;
  sixBR: number | null;
  units: number | null;
}

export function fromHousingConnect(lottery: HousingConnectLottery): AffordableListing {
  const markers = lottery.markers ?? [];
  const building = markers.find((marker) => num(marker.lat) !== null && num(marker.lng) !== null) ?? markers[0];
  const rents = (lottery.rents ?? "")
    .split(",")
    .map((rent) => num(rent.trim()))
    .filter((rent): rent is number => rent !== null && rent > 0);
  const counts = [
    lottery.studios,
    lottery.oneBR,
    lottery.twoBR,
    lottery.threeBR,
    lottery.fourBR,
    lottery.fiveBR,
    lottery.sixBR,
  ];
  return {
    id: `nyc-${lottery.lotteryId}`,
    city: "nyc",
    name: tidy(lottery.lotteryName),
    address: building?.address ? tidy(building.address) : null,
    zip: building?.zip?.trim().slice(0, 5) || null,
    lat: num(building?.lat),
    lng: num(building?.lng),
    ...range(rents),
    bedrooms: counts.flatMap((count, bedrooms) => (count && count > 0 ? [bedrooms] : [])),
    units: lottery.units && lottery.units > 0 ? lottery.units : null,
    kind: "lottery",
    applyBy: lottery.lotteryEndDate?.slice(0, 10) ?? null,
    url: `https://housingconnect.nyc.gov/PublicWeb/details/${lottery.lotteryId}`,
    source: HOUSING_CONNECT,
  };
}

async function newYork(today: string): Promise<AffordableListing[]> {
  const found = await getJson<{ rentals: HousingConnectLottery[] | null }>(HOUSING_CONNECT_API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(HOUSING_CONNECT_SEARCH),
    timeoutMs: 30_000,
  });
  // The search only returns lotteries that are open; the date check covers a stale answer.
  return (found.rentals ?? []).map(fromHousingConnect).filter((listing) => stillOpen(listing, today));
}

// ---------------------------------------------------------------------------------------------
// San Francisco: DAHLIA

const DAHLIA_API = "https://housing.sfgov.org/api/v1/listings.json?type=rental";
const DAHLIA: Source = { name: "San Francisco DAHLIA", url: "https://housing.sfgov.org/listings/for-rent" };

/** The units of one size in a listing. */
export interface DahliaUnitSummary {
  /** "Studio", "1 BR", "2 BR", and so on, or "SRO" for a single room. */
  unitType: string | null;
  /** Null where rent is a share of income. */
  minMonthlyRent: number | null;
  maxMonthlyRent: number | null;
  /** How many of this size are open to apply for now. */
  availability: number | null;
}

/** A listing as DAHLIA returns it (the fields used here). */
export interface DahliaListing {
  Id: string;
  Name: string;
  /** "New rental" or "Re-rental"; "New sale" and "Resale" are homes to buy. */
  Tenure: string | null;
  /** "Standard Lottery", "Waitlist Listing", or "First Come, First Served". */
  Listing_Type: string | null;
  /** The moment applications close: "2027-01-07T01:00:00.000+0000". */
  Application_Due_Date: string | null;
  Building_Street_Address: string | null;
  Building_Zip_Code: string | null;
  Units_Available: number | null;
  hasWaitlist: boolean | null;
  unitSummaries: { general: DahliaUnitSummary[] | null; reserved: DahliaUnitSummary[] | null } | null;
}

/**
 * True for a rental whose deadline is still ahead, which is how DAHLIA's own page decides what
 * to show as open. Listings stay in the feed for months after they close.
 */
export function dahliaIsOpen(listing: DahliaListing, now: Date): boolean {
  if (!/rental/i.test(listing.Tenure ?? "") || !listing.Application_Due_Date) return false;
  return new Date(listing.Application_Due_Date).getTime() > now.getTime();
}

function dahliaBedrooms(unitType: string | null): number | null {
  if (!unitType) return null;
  if (/^(studio|sro)$/i.test(unitType.trim())) return 0;
  const match = /^(\d+)\s*BR$/i.exec(unitType.trim());
  return match ? Number(match[1]) : null;
}

function dahliaKind(listingType: string | null): AffordableListing["kind"] {
  if (/first come/i.test(listingType ?? "")) return "first-come";
  return /waitlist/i.test(listingType ?? "") ? "waitlist" : "lottery";
}

export function fromDahlia(listing: DahliaListing): AffordableListing {
  const summaries = [...(listing.unitSummaries?.general ?? []), ...(listing.unitSummaries?.reserved ?? [])];
  // A re-rental lists every size in the building. Only the sizes with a unit free count, unless
  // the listing also takes names for a waitlist, which is for every size.
  const free = summaries.filter((summary) => listing.hasWaitlist || (summary.availability ?? 0) > 0);
  const offered = free.length > 0 ? free : summaries;
  const rents = offered
    .flatMap((summary) => [summary.minMonthlyRent, summary.maxMonthlyRent])
    .filter((rent): rent is number => rent !== null && rent > 0);
  const due = listing.Application_Due_Date ? new Date(listing.Application_Due_Date) : null;
  return {
    id: `sf-${listing.Id}`,
    city: "sf",
    name: tidy(listing.Name),
    address: listing.Building_Street_Address ? tidy(listing.Building_Street_Address) : null,
    zip: listing.Building_Zip_Code?.trim().slice(0, 5) || null,
    lat: null,
    lng: null,
    ...range(rents),
    bedrooms: sortedUnique(
      offered.map((summary) => dahliaBedrooms(summary.unitType)).filter((count): count is number => count !== null),
    ),
    units: listing.Units_Available && listing.Units_Available > 0 ? listing.Units_Available : null,
    kind: dahliaKind(listing.Listing_Type),
    applyBy: due && !Number.isNaN(due.getTime()) ? dateIn("sf", due) : null,
    url: `https://housing.sfgov.org/listings/${encodeURIComponent(listing.Id)}`,
    source: DAHLIA,
  };
}

async function sanFrancisco(now: Date): Promise<AffordableListing[]> {
  const found = await getJson<{ listings: DahliaListing[] | null }>(DAHLIA_API, { timeoutMs: 30_000 });
  return (found.listings ?? []).filter((listing) => dahliaIsOpen(listing, now)).map(fromDahlia);
}

// ---------------------------------------------------------------------------------------------
// Boston: Metrolist, placed with the Census batch geocoder

const METROLIST_API = "https://www.boston.gov/metrolist/api/v1/developments?_format=json";
const METROLIST: Source = { name: "Boston Metrolist", url: "https://www.boston.gov/metrolist/search" };
const CENSUS_BATCH = "https://geocoding.geo.census.gov/geocoder/locations/addressbatch";

/** One group of identical units in a listing. */
export interface MetrolistUnit {
  count: number | null;
  bedrooms: number | null;
  /** Null where rent is a share of income. */
  price: number | null;
  /** "monthly" for a rent, "once" for a sale price. */
  priceRate: string | null;
}

/** A listing as Metrolist returns it (the fields used here). */
export interface MetrolistDevelopment {
  id: string;
  title: string;
  /** "rent" or "sale". */
  offer: string | null;
  /** "lottery", "waitlist", or "first" (first come, first served). */
  assignment: string | null;
  slug: string;
  /** The town: Metrolist covers Greater Boston. */
  city: string | null;
  /** Filled in for Boston itself: "Dorchester", "Chinatown". */
  neighborhood: string | null;
  /** As typed by whoever posted it: "350 Meridian st East Boston MA". */
  streetAddress: string | null;
  units: MetrolistUnit[] | null;
  incomeRestricted: boolean | null;
  /** YYYY-MM-DD, or "" when there is no deadline. */
  applicationDueDate: string | null;
}

/** "350 Meridian st" from "350 Meridian st East Boston MA": the street alone, for showing and for geocoding. */
export function metrolistStreet(development: MetrolistDevelopment): string | null {
  let street = (development.streetAddress ?? "")
    .replace(/[`"]/g, "")
    .split(/[,;]/)[0]
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+(MA|Massachusetts)\.?$/i, "");
  for (const place of [development.neighborhood, "Boston"]) {
    if (place && street.toLowerCase().endsWith(` ${place.toLowerCase()}`)) {
      street = street.slice(0, -place.length).trim();
    }
  }
  return street || null;
}

export function fromMetrolist(development: MetrolistDevelopment): AffordableListing {
  const units = development.units ?? [];
  const rents = units
    .filter((unit) => unit.priceRate === "monthly")
    .map((unit) => unit.price)
    .filter((rent): rent is number => typeof rent === "number" && rent > 0);
  const total = units.reduce((sum, unit) => sum + (unit.count ?? 0), 0);
  const street = metrolistStreet(development);
  const kind =
    development.assignment === "lottery" ? "lottery" : development.assignment === "waitlist" ? "waitlist" : "first-come";
  return {
    id: `boston-${development.id}`,
    city: "boston",
    name: tidy(development.title),
    address: street ? tidy(street) : null,
    zip: null,
    lat: null,
    lng: null,
    ...range(rents),
    bedrooms: sortedUnique(units.map((unit) => unit.bedrooms).filter((count): count is number => typeof count === "number")),
    units: total > 0 ? total : null,
    kind,
    applyBy: development.applicationDueDate || null,
    url: `https://www.boston.gov/metrolist/search/housing/${encodeURIComponent(development.slug)}`,
    source: METROLIST,
  };
}

/**
 * The income-restricted rentals in Boston itself whose deadline has not passed, each once.
 * Metrolist repeats a listing that has more than one building type.
 */
export function openInBoston(developments: MetrolistDevelopment[], today: string): MetrolistDevelopment[] {
  const seen = new Set<string>();
  return developments.filter((development) => {
    if (development.offer !== "rent" || development.incomeRestricted !== true) return false;
    if (development.city?.trim().toLowerCase() !== "boston") return false;
    if (development.applicationDueDate && development.applicationDueDate < today) return false;
    if (seen.has(development.id)) return false;
    seen.add(development.id);
    return true;
  });
}

/** The ZIP codes whose area carries a neighbourhood's name: "Fenway" finds the two called "Fenway-Kenmore". */
export function zipsNamed(neighborhood: string | null, areas: { zip: string; name: string | null }[]): string[] {
  const wanted = neighborhood?.trim().toLowerCase();
  if (!wanted) return [];
  return areas.filter((area) => area.name?.toLowerCase().startsWith(wanted)).map((area) => area.zip);
}

const quoted = (value: string) => `"${value.replace(/"/g, "")}"`;

/**
 * The file the Census batch geocoder takes: id, street, city, state, and ZIP code. Each address is
 * asked first as a Boston address, then once per ZIP code of its neighbourhood. Boston absorbed
 * towns that kept their street names, so "15 Essex Street, Boston" alone is a tie between
 * Chinatown and Charlestown; a street with only a ZIP code matches inside that ZIP code or not
 * at all. The id is the address's position and the attempt: "3.0", "3.1".
 */
export function censusBatchCsv(addresses: { street: string | null; zips: string[] }[]): string {
  const rows: string[] = [];
  addresses.forEach(({ street, zips }, index) => {
    if (!street) return;
    rows.push([`${index}.0`, street, "Boston", "MA", ""].map(quoted).join(","));
    zips.forEach((zip, attempt) => {
      rows.push([`${index}.${attempt + 1}`, street, "", "MA", zip].map(quoted).join(","));
    });
  });
  return rows.join("\n");
}

type Placed = Pick<AffordableListing, "zip" | "lat" | "lng">;

/**
 * Read the geocoder's answer, one line per row sent, in any order:
 *   "3.0","15 essex street, Boston, MA, ","Tie"
 *   "3.1","15 essex street, , MA, 02111","Match","Exact","15 ESSEX ST, BOSTON, MA, 02111","-71.0617,42.3524","85710446","R"
 * Gives each address's position its earliest matching attempt. A "Non_Exact" match is kept only
 * when it has the house number and first word of the street that were asked for: the geocoder
 * will otherwise turn "114 West Grove Street" into "114 Grove St", a different street.
 */
export function parseCensusBatch(csv: string): Map<number, Placed> {
  const best = new Map<number, { attempt: number; placed: Placed }>();
  for (const line of csv.split(/\r?\n/)) {
    const [id, asked, status, quality, matched, point] = [...line.matchAll(/"([^"]*)"/g)].map((cell) => cell[1]);
    if (status !== "Match" || !matched || !point) continue;
    const [index, attempt] = id.split(".").map(Number);
    const zip = /(\d{5})$/.exec(matched)?.[1];
    const [lng, lat] = point.split(",").map(Number);
    if (!Number.isInteger(index) || !zip || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const firstWords = (text: string) => text.split(",")[0].toLowerCase().split(/\s+/).slice(0, 2).join(" ");
    if (quality !== "Exact" && firstWords(asked) !== firstWords(matched)) continue;
    const earlier = best.get(index);
    if (!earlier || attempt < earlier.attempt) best.set(index, { attempt, placed: { zip, lat, lng } });
  }
  return new Map([...best].map(([index, { placed }]) => [index, placed]));
}

async function censusBatch(csv: string): Promise<string> {
  const form = new FormData();
  form.set("addressFile", new Blob([csv], { type: "text/csv" }), "addresses.csv");
  form.set("benchmark", "Public_AR_Current");
  let response: Response;
  try {
    response = await fetch(CENSUS_BATCH, {
      method: "POST",
      body: form,
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    throw new UpstreamError(`The Census geocoder did not respond: ${(error as Error).message}`);
  }
  if (!response.ok) throw new UpstreamError(`The Census geocoder returned ${response.status}`, response.status);
  return response.text();
}

async function boston(today: string): Promise<AffordableListing[]> {
  const all = await getJson<MetrolistDevelopment[]>(METROLIST_API, { timeoutMs: 30_000 });
  const open = openInBoston(all, today);
  if (open.length === 0) return [];
  const areas = zipAreas("boston");
  const csv = censusBatchCsv(
    open.map((development) => ({
      street: metrolistStreet(development),
      zips: zipsNamed(development.neighborhood, areas),
    })),
  );
  const placed = parseCensusBatch(await censusBatch(csv));
  return open.map((development, index) => ({ ...fromMetrolist(development), ...placed.get(index) }));
}

// ---------------------------------------------------------------------------------------------

const LOADERS: Partial<Record<CityId, (now: Date) => Promise<AffordableListing[]>>> = {
  nyc: (now) => newYork(dateIn("nyc", now)),
  sf: sanFrancisco,
  boston: (now) => boston(dateIn("boston", now)),
};

/** The cities with a source. The others always answer with an empty list. */
export const AFFORDABLE_LISTING_CITIES = Object.keys(LOADERS) as CityId[];

/**
 * Every income-restricted rental taking applications in a city today, soonest deadline first.
 * Empty for Chicago, Philadelphia, and Pittsburgh, which have no source. One request for New
 * York and San Francisco, two for Boston. The answer is the same for every visitor, so it is
 * kept for 12 hours: a listing can close in that time, and `stillOpen` re-checks one cheaply.
 * Throws `UpstreamError` when a portal or the geocoder fails.
 */
export function openAffordableListings(city: CityId): Promise<AffordableListing[]> {
  return memo(`affordable-listings:${city}`, 12 * HOURS, async () => {
    const listings = (await LOADERS[city]?.(new Date())) ?? [];
    return listings.sort(byDeadline);
  });
}
