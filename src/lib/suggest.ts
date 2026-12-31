// Suggests where to live: ranks a city's ZIP-code areas against someone's office, budget
// and priorities.
//
// It works in two stages so the page stays fast without storing anything city-wide:
//   1. Every ZIP code in the city is scored instantly on rent (Zillow) and an estimated
//      commute from its middle point. Limits are applied here.
//   2. The best SHORTLIST_SIZE on commute and rent are then graded live on safety and on
//      what is nearby, and the final ranking uses all four topics.
//
// With a listings service connected (see listings/index.ts), stage 1 also knows which areas
// have homes on the market that match the bedrooms and budget asked for. An area with a
// matching listing fits the budget whatever its typical rent, and its rent becomes the
// middle asking rent of those listings.
//
// What to know about the numbers: each area is measured around one point, the centre of
// the addresses in its ZIP code (see scripts/fetch-rent.mjs), so a large or uneven ZIP code
// is only roughly represented. Crime is counted within 400 to 600 m of that point.

import "server-only";
import { cacheLife } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ADAPTERS } from "./cities";
import { CITIES } from "./cities/meta";
import { TRANSITOUS, fastestEstimate, freeRoutingEnabled, reachKm } from "./commute";
import type { AreaSort } from "./criteria";
import { isShortStay } from "./constants";
import { searchListings, listingsEnabled } from "./listings";
import { openAffordableListings, type AffordableListing } from "./listings/lotteries";
import type { AreaListings, Listing, ListingsFound } from "./listings/types";
import { rentForSize } from "./rent-by-size";
import { curve, overallScore } from "./scoring";
import { travelTimesFrom } from "./sources/routing";
import { geocodePoint } from "./sources/geocode";
import { getJson } from "./sources/http";
import { summariseAround, type PlaceSummary } from "./sources/overpass";
import { cityRent, rentSeriesFor, zipAreas, type ZipArea } from "./sources/rent";
import { commuteTopic, failed, neighborhoodTopic, rentTopic, safetyTopic } from "./topics";
import type { CityId, CommuteResult, Geo, Profile, Topic, TopicId, TravelMode } from "./types";
import { clamp, distanceM } from "./util";

const SHORTLIST_SIZE = 16;
const SHOWN = 8;
/** How many of an area's matching listings are sent to the page. */
const LISTINGS_SHOWN = 5;
/** In flexible mode, areas further over than this are not "near misses" and are left out. */
const MAX_OVER_MINUTES = 20;
const MAX_OVER_BUDGET = 0.25;

export interface SuggestInput {
  city: CityId;
  office: { address: string; lat: number; lng: number } | null;
  /** Every way the person is willing to travel. Never empty. */
  modes: TravelMode[];
  maxMinutes: number;
  rentMax: number | null;
  /** 0 is a studio; 3 means three or more. Only real listings can be filtered by it. */
  bedrooms: number;
  /** The shortest lease wanted, in months; 12 is a standard year or longer. */
  stayMonths: number;
  priorities: TopicId[];
  /** True: only areas inside both limits. False: near misses are allowed and flagged. */
  strict: boolean;
  /** Order by overall fit (the default), or by commute or rent alone. */
  sort?: AreaSort;
}

export interface AreaSuggestion {
  zip: string;
  name: string;
  lat: number;
  lng: number;
  rent: number;
  /**
   * Where `rent` comes from: listings on the market now, an estimate for the wanted size
   * (see rent-by-size.ts), or Zillow's typical figure for all sizes.
   */
  rentBasis: "listings" | "estimate" | "typical";
  /** Matching homes on the market. Null when no listings service is connected or it was not asked. */
  listings: AreaListings | null;
  /** Income-restricted homes in this ZIP code that are taking applications now, for the wanted size. */
  affordable: AffordableListing[];
  commuteMinutes: number | null;
  /** The way of travelling that gives that time: the quickest of the ones asked for. */
  commuteMode: TravelMode | null;
  /** Dollars a month over the budget, or 0. */
  overBudget: number;
  /** Minutes over the longest acceptable commute, or 0. */
  overCommute: number;
  score: number | null;
  topics: Topic[];
}

export interface Suggestions {
  areas: AreaSuggestion[];
  /** ZIP codes in the city with a rent figure. */
  total: number;
  /** How many of those are inside both limits. */
  fitting: number;
  /** True when hard limits were asked for but nothing fitted, so near misses are shown instead. */
  relaxed: boolean;
  /** The listings services that answered. Empty when none is connected or none answered. */
  listingSources: { name: string; url: string }[];
  /** True when a service had more matches than were fetched, so counts are a minimum. */
  listingsTruncated: boolean;
  /** Connected services that could not answer, each as a sentence to show. */
  listingProblems: string[];
  /** True when commute times are real routes and timetables, not estimates from distance. */
  commuteRouted: boolean;
}

interface Candidate {
  area: ZipArea;
  /** The rent the area is judged on: the middle matching listing, or an estimate for the wanted size. */
  rent: number;
  rentBasis: AreaSuggestion["rentBasis"];
  /** True when the commute time is a real route or timetable, not an estimate from distance. */
  commuteRouted: boolean;
  /** Matching listings, cheapest first. Null when listings were not searched. */
  listings: Listing[] | null;
  commuteMinutes: number | null;
  commuteMode: TravelMode | null;
  distanceKm: number | null;
  overBudget: number;
  overCommute: number;
  prelim: number;
}

const COMMUTE_CURVE: [number, number][] = [
  [15, 100], [25, 92], [35, 82], [45, 70], [60, 52], [75, 35], [90, 20], [120, 5],
];

/** Rent against the budget (or the city's typical rent): anything affordable scores well, and overruns fall fast. */
function rentFit(rent: number, reference: number): number {
  const ratio = rent / reference;
  if (ratio <= 1) return 82 + Math.min(18, (1 - ratio) * 60);
  return clamp(82 - (ratio - 1) * 200, 5, 82);
}

/**
 * Points taken off an area that misses a limit, so that with near misses allowed an area
 * that fits still ranks above a slightly better one that does not: 10% over budget costs
 * 8 points, and each minute over the longest trip costs 1.
 */
function overrunPenalty(overBudget: number, rentMax: number | null, overCommute: number): number {
  const budgetShare = rentMax && overBudget > 0 ? overBudget / rentMax : 0;
  return budgetShare * 80 + overCommute;
}

const KM_PER_MILE = 1.609344;

/**
 * Homes on the market that match the bedrooms and budget, within reach of the office (or
 * across the city when no office is given). Null when no listings service is connected,
 * when the stay is short (these are standard leases), or when the service fails: Explore
 * then falls back to typical rents.
 */
async function matchingListings(input: SuggestInput): Promise<ListingsFound | null> {
  if (!listingsEnabled() || isShortStay(input.stayMonths)) return null;
  const bounds = CITIES[input.city].bounds;
  const centre = input.office ?? CITIES[input.city].center;
  // ZIP codes are judged at their middle point, so look a little past the commute limit.
  const radiusKm = input.office
    ? reachKm(input.maxMinutes, input.modes) + 2.5
    : distanceM(bounds.south, bounds.west, bounds.north, bounds.east) / 2000;
  try {
    return await searchListings({
      // Rounded so that nearby searches share one cached answer.
      lat: Math.round(centre.lat * 1000) / 1000,
      lng: Math.round(centre.lng * 1000) / 1000,
      radiusMiles: Math.ceil((radiusKm / KM_PER_MILE) * 2) / 2,
      rentMax: input.rentMax,
      bedrooms: input.bedrooms,
    });
  } catch (error) {
    // A render that Next.js abandons part-way is not a failed lookup: let it stop.
    unstable_rethrow(error);
    console.error("[stoop] listings failed to load:", (error as Error).message);
    return { listings: [], truncated: false, sources: [], problems: ["Listings could not be loaded just now."] };
  }
}

function byZip(found: ListingsFound | null): Map<string, Listing[]> | null {
  // With no service answering, areas fall back to typical rents.
  if (!found || found.sources.length === 0) return null;
  const groups = new Map<string, Listing[]>();
  for (const listing of found.listings) {
    if (!listing.zip) continue;
    const group = groups.get(listing.zip) ?? [];
    group.push(listing);
    groups.set(listing.zip, group);
  }
  for (const group of groups.values()) group.sort((a, b) => a.rent - b.rent);
  return groups;
}

type RoutedTimes = Record<string, { minutes: number; mode: TravelMode }>;

/**
 * Real travel times from every ZIP code in the city to the office, arriving by 9am on a
 * working day, by the fastest of the ways asked for. Two requests per way of travelling.
 * Kept for a day. Driving is left out: free routing ignores traffic.
 */
async function routedTimesFor(city: CityId, lat: number, lng: number, modes: TravelMode[]): Promise<RoutedTimes> {
  "use cache";
  cacheLife("days");
  const areas = zipAreas(city);
  const points = areas.map((area) => ({ lat: area.lat, lng: area.lng }));
  const best: RoutedTimes = {};
  for (const mode of modes) {
    if (mode === "car") continue;
    const minutes = await travelTimesFrom(city, { lat, lng }, points, mode, new Date(), "to");
    minutes.forEach((value, index) => {
      const zip = areas[index].zip;
      if (value !== null && (!best[zip] || value < best[zip].minutes)) best[zip] = { minutes: value, mode };
    });
  }
  return best;
}

/**
 * Income-restricted homes taking applications now, by ZIP code: city housing lotteries,
 * waitlists, and first-come listings (New York, San Francisco, and Boston publish them).
 * Only those offering the wanted size, when the listing says which sizes it has. A failed
 * lookup just means none are shown.
 */
async function affordableByZip(input: SuggestInput): Promise<Map<string, AffordableListing[]>> {
  const groups = new Map<string, AffordableListing[]>();
  try {
    for (const listing of await openAffordableListings(input.city)) {
      if (!listing.zip) continue;
      const sizeOffered =
        listing.bedrooms.length === 0 ||
        listing.bedrooms.some((size) => (input.bedrooms >= 3 ? size >= 3 : size === input.bedrooms));
      if (!sizeOffered) continue;
      groups.set(listing.zip, [...(groups.get(listing.zip) ?? []), listing]);
    }
  } catch (error) {
    unstable_rethrow(error);
    console.error("[stoop] affordable listings failed to load:", (error as Error).message);
  }
  return groups;
}

/** Routed times when the routing service is switched on and answers; otherwise null. */
async function routedTimes(input: SuggestInput): Promise<RoutedTimes | null> {
  if (!input.office || !freeRoutingEnabled()) return null;
  try {
    const times = await routedTimesFor(
      input.city,
      Math.round(input.office.lat * 1e4) / 1e4,
      Math.round(input.office.lng * 1e4) / 1e4,
      input.modes,
    );
    return Object.keys(times).length ? times : null;
  } catch (error) {
    unstable_rethrow(error);
    console.error("[stoop] routed commute times failed to load:", (error as Error).message);
    return null;
  }
}

/** Every ZIP code in the city, scored on the two things known without asking anyone: rent and distance. */
function allCandidates(
  input: SuggestInput,
  listings: Map<string, Listing[]> | null = null,
  routed: RoutedTimes | null = null,
): Candidate[] {
  const reference = input.rentMax ?? cityRent(input.city) ?? 3000;
  const weight = (id: TopicId) => (input.priorities.includes(id) ? 2 : 1);
  return zipAreas(input.city).map((area) => {
    const distanceKm = input.office
      ? distanceM(area.lat, area.lng, input.office.lat, input.office.lng) / 1000
      : null;
    const estimated = distanceKm === null ? null : fastestEstimate(distanceKm, input.modes);
    // A real route beats the estimate, unless driving was asked for and is estimated quicker.
    const real = routed?.[area.zip] ?? null;
    const drive = input.modes.includes("car") && distanceKm !== null ? fastestEstimate(distanceKm, ["car"]) : null;
    const quickest = real ? (drive && drive.minutes < real.minutes ? drive : real) : estimated;
    const commuteRouted = real !== null && quickest === real;
    const commuteMinutes = quickest?.minutes ?? null;
    const commuteMode = quickest?.mode ?? null;
    const matches = listings ? (listings.get(area.zip) ?? []) : null;
    // With matching homes on the market, the area is judged on their middle asking rent.
    // Otherwise on an estimate for the wanted size, or failing that the all-sizes figure.
    const sized = rentForSize(input.city, area.zip, area.rent, input.bedrooms);
    const rent = matches?.length ? matches[Math.floor((matches.length - 1) / 2)].rent : (sized?.rent ?? area.rent);
    const rentBasis: Candidate["rentBasis"] = matches?.length ? "listings" : sized ? "estimate" : "typical";
    const overBudget = input.rentMax && rent > input.rentMax ? rent - input.rentMax : 0;
    const overCommute = commuteMinutes !== null && commuteMinutes > input.maxMinutes ? commuteMinutes - input.maxMinutes : 0;
    let total = rentFit(rent, reference) * weight("rent");
    let weights = weight("rent");
    if (commuteMinutes !== null) {
      total += (curve(commuteMinutes, COMMUTE_CURVE) - (overCommute > 0 ? 8 : 0)) * weight("commute");
      weights += weight("commute");
    }
    const prelim = total / weights - overrunPenalty(overBudget, input.rentMax, overCommute);
    return {
      area,
      rent,
      rentBasis,
      listings: matches,
      commuteMinutes,
      commuteMode,
      commuteRouted,
      distanceKm,
      overBudget,
      overCommute,
      prelim,
    };
  });
}

function shortlist(
  input: SuggestInput,
  listings: Map<string, Listing[]> | null,
  routed: RoutedTimes | null,
): { candidates: Candidate[]; total: number; fitting: number; relaxed: boolean } {
  const all = allCandidates(input, listings, routed);
  const fits = all.filter((c) => c.overBudget === 0 && c.overCommute === 0);
  const nearMisses = all.filter(
    (c) => c.overCommute <= MAX_OVER_MINUTES && c.overBudget <= (input.rentMax ?? Infinity) * MAX_OVER_BUDGET,
  );
  const relaxed = input.strict && fits.length === 0;
  const pool = input.strict && !relaxed ? fits : nearMisses.length ? nearMisses : all;
  // Commute and rent are known for every area, so sorting by one of them picks the true
  // top of the city and grades just those. Sorting by fit grades a longer shortlist, because
  // safety and what is nearby can reorder it.
  const byOne =
    input.sort === "rent"
      ? (a: Candidate, b: Candidate) => a.rent - b.rent
      : input.sort === "commute"
        ? (a: Candidate, b: Candidate) => (a.commuteMinutes ?? Infinity) - (b.commuteMinutes ?? Infinity)
        : null;
  return {
    candidates: byOne
      ? [...pool].sort(byOne).slice(0, SHOWN)
      : [...pool].sort((a, b) => b.prelim - a.prelim).slice(0, SHORTLIST_SIZE),
    total: all.length,
    fitting: fits.length,
    relaxed,
  };
}

function areaGeo(city: CityId, area: ZipArea): Geo {
  return {
    city,
    input: area.zip,
    label: area.name ?? `ZIP code ${area.zip}`,
    lat: area.lat,
    lng: area.lng,
    zip: area.zip,
    // The whole ZIP code stands in for the census tract when working out residents nearby.
    tract: { geoid: area.zip, population: area.population, landSqM: area.landSqM },
    ids: {},
    neighborhood: area.name,
  };
}

/**
 * How far around an area's centre crime is counted: wider for a bigger ZIP code, but capped
 * at 600 m. Beyond that the cities' APIs take many seconds per area, and the centre is
 * already where the ZIP code's addresses are.
 */
function areaRadiusM(area: ZipArea): number {
  return Math.round(clamp(Math.sqrt(area.landSqM / Math.PI), 400, 600));
}

async function areaCrime(geo: Geo, radiusM: number) {
  "use cache";
  cacheLife("days");
  return ADAPTERS[geo.city].crime(geo, radiusM);
}

async function areaPlaces(points: { lat: number; lng: number }[]): Promise<PlaceSummary[]> {
  "use cache";
  cacheLife("weeks");
  return summariseAround(points);
}

/** Run `task` over `items`, at most `limit` at a time, keeping results in order. Failures become null. */
async function pooled<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<(R | null)[]> {
  const results: (R | null)[] = new Array(items.length).fill(null);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = await task(items[index]);
      } catch (error) {
        unstable_rethrow(error);
        console.error("[stoop] an area's data failed to load:", (error as Error).message);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Grade a set of candidate areas live on safety and what is nearby, in the order given. */
async function grade(input: SuggestInput, candidates: Candidate[]): Promise<AreaSuggestion[]> {
  const geos = candidates.map((c) => areaGeo(input.city, c.area));

  const [crimes, places] = await Promise.all([
    pooled(candidates, 4, (c) => areaCrime(areaGeo(input.city, c.area), areaRadiusM(c.area))),
    areaPlaces(candidates.map((c) => ({ lat: c.area.lat, lng: c.area.lng }))).catch((error) => {
      unstable_rethrow(error);
      console.error("[stoop] nearby places failed to load:", (error as Error).message);
      return null;
    }),
  ]);

  // The topic builders expect a profile; this is the part of one the form supplies.
  const profile: Profile = {
    officeCity: input.city,
    officeAddress: input.office?.address ?? null,
    officeLat: input.office?.lat ?? null,
    officeLng: input.office?.lng ?? null,
    travelModes: input.modes,
    maxMinutes: input.maxMinutes,
    rentMin: null,
    rentMax: input.rentMax,
    bedrooms: input.bedrooms,
    stayMonths: input.stayMonths,
    priorities: input.priorities,
    alerts: false,
  };
  const noUnit = { floor: null, facing: null, askingRent: null };

  return candidates.map((candidate, index) => {
    const geo = geos[index];
    const trip: CommuteResult | null =
      candidate.commuteMinutes === null
        ? null
        : {
            minutes: candidate.commuteMinutes,
            mode: candidate.commuteMode ?? input.modes[0],
            routed: candidate.commuteRouted,
            summary: null,
            source: candidate.commuteRouted ? TRANSITOUS : undefined,
            distanceKm: Math.round((candidate.distanceKm ?? 0) * 10) / 10,
          };
    // No reports at all across an area this size means the sample point missed the data
    // (water, an airport, a boundary), not that the area is crime-free. Leave it ungraded.
    const crime = crimes[index]?.nearby === 0 ? null : crimes[index];
    const topics: Topic[] = [
      commuteTopic(trip, profile),
      rentTopic(rentSeriesFor(input.city, candidate.area.zip), geo, profile, noUnit, {
        sized:
          candidate.rentBasis === "typical"
            ? null
            : {
                rent: candidate.rent,
                label: candidate.rentBasis === "listings" ? "Middle matching listing" : "Estimated rent for this size",
                note:
                  candidate.rentBasis === "listings"
                    ? "The middle asking rent among listings that match the search."
                    : "Zillow's typical rent for all sizes, scaled by how this size compares in census data.",
              },
      }),
      crime ? safetyTopic(crime, geo) : failed("safety"),
      neighborhoodTopic(geo, places ? places[index] : null, null),
    ];
    return {
      zip: candidate.area.zip,
      name: candidate.area.name ?? `ZIP code ${candidate.area.zip}`,
      lat: candidate.area.lat,
      lng: candidate.area.lng,
      rent: candidate.rent,
      rentBasis: candidate.rentBasis,
      listings: candidate.listings
        ? {
            count: candidate.listings.length,
            from: candidate.listings[0]?.rent ?? 0,
            sample: candidate.listings.slice(0, LISTINGS_SHOWN),
          }
        : null,
      affordable: [],
      commuteMinutes: candidate.commuteMinutes,
      commuteMode: candidate.commuteMode,
      overBudget: candidate.overBudget,
      overCommute: candidate.overCommute,
      score: fitScore(overallScore(topics, input.priorities), candidate, input.rentMax),
      topics,
    };
  });
}

export async function suggestAreas(input: SuggestInput): Promise<Suggestions> {
  const [found, routed, affordable] = await Promise.all([
    matchingListings(input),
    routedTimes(input),
    affordableByZip(input),
  ]);
  const { candidates, total, fitting, relaxed } = shortlist(input, byZip(found), routed);
  const areas = await grade(input, candidates);
  for (const area of areas) area.affordable = affordable.get(area.zip) ?? [];
  // Sorted by commute or rent, the shortlist is already in order.
  if (!input.sort || input.sort === "match") areas.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return {
    areas: areas.slice(0, SHOWN),
    total,
    fitting,
    relaxed,
    listingSources: found?.sources ?? [],
    listingsTruncated: found?.truncated ?? false,
    listingProblems: found?.problems ?? [],
    commuteRouted: routed !== null,
  };
}

/** Grade specific ZIP codes against the same criteria, for comparing two suggestions side by side. */
export async function gradeAreas(input: SuggestInput, zips: string[]): Promise<AreaSuggestion[]> {
  const [found, routed] = await Promise.all([matchingListings(input), routedTimes(input)]);
  const all = allCandidates(input, byZip(found), routed);
  const chosen = zips
    .map((zip) => all.find((candidate) => candidate.area.zip === zip))
    .filter((candidate): candidate is Candidate => candidate !== undefined);
  return grade(input, chosen);
}

function fitScore(score: number | null, candidate: Candidate, rentMax: number | null): number | null {
  if (score === null) return null;
  return Math.max(0, Math.round(score - overrunPenalty(candidate.overBudget, rentMax, candidate.overCommute)));
}

/** Where an office address is. Kept for weeks: offices do not move. Null when it cannot be found. */
export async function officePoint(city: CityId, address: string) {
  "use cache";
  cacheLife("weeks");
  return geocodePoint(city, address);
}

export type OfficeResult =
  | { office: { address: string; lat: number; lng: number } | null; problem: null }
  | { office: null; problem: string };

/**
 * Turn the office typed on the page into a point. A signed-in user's saved office is
 * already located, so it is reused; anything else is looked up.
 */
export async function resolveOffice(city: CityId, address: string, profile: Profile): Promise<OfficeResult> {
  if (!address) return { office: null, problem: null };
  if (
    address === profile.officeAddress &&
    city === profile.officeCity &&
    profile.officeLat !== null &&
    profile.officeLng !== null
  ) {
    return { office: { address, lat: profile.officeLat, lng: profile.officeLng }, problem: null };
  }
  try {
    const point = await officePoint(city, address);
    if (point) return { office: { address, lat: point.lat, lng: point.lng }, problem: null };
    return { office: null, problem: `We couldn't find "${address}". Check the street number and the city.` };
  } catch {
    return { office: null, problem: "The address lookup service isn't responding. Try again in a minute." };
  }
}

export interface AreaOutlines {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: Record<string, unknown>; geometry: unknown }[];
}

/** Simplified outlines of ZIP codes for drawing on the map, from the Census. Null if unavailable. */
export async function areaOutlines(zips: string[]): Promise<AreaOutlines | null> {
  "use cache";
  cacheLife("weeks");
  if (zips.length === 0) return null;
  const query = new URLSearchParams({
    where: `ZCTA5 IN (${zips.map((zip) => `'${zip.replace(/\D/g, "")}'`).join(",")})`,
    outFields: "ZCTA5",
    outSR: "4326",
    geometryPrecision: "5",
    maxAllowableOffset: "0.0002",
    f: "geojson",
  });
  try {
    const data = await getJson<AreaOutlines>(
      `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/7/query?${query}`,
      { timeoutMs: 20_000 },
    );
    return data.features?.length ? data : null;
  } catch {
    return null;
  }
}
