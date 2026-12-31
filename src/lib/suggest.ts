// Suggests where to live: ranks a city's ZIP-code areas against someone's office, budget
// and priorities.
//
// It works in two stages so the page stays fast without storing anything city-wide:
//   1. Every ZIP code in the city is scored instantly on rent (Zillow) and an estimated
//      commute from its middle point. Limits are applied here.
//   2. The best SHORTLIST_SIZE on commute and rent are then graded live on safety and on
//      what is nearby, and the final ranking uses all four topics.
//
// What to know about the numbers: each area is measured around one point, the centre of
// the addresses in its ZIP code (see scripts/fetch-rent.mjs), so a large or uneven ZIP code
// is only roughly represented. Crime is counted within 400 to 600 m of that point.

import "server-only";
import { cacheLife } from "next/cache";
import { ADAPTERS } from "./cities";
import { fastestEstimate } from "./commute";
import type { AreaSort } from "./criteria";
import { curve, overallScore } from "./scoring";
import { geocodePoint } from "./sources/geocode";
import { getJson } from "./sources/http";
import { summariseAround, type PlaceSummary } from "./sources/overpass";
import { cityRent, rentSeriesFor, zipAreas, type ZipArea } from "./sources/rent";
import { commuteTopic, failed, neighborhoodTopic, rentTopic, safetyTopic } from "./topics";
import type { CityId, CommuteResult, Geo, Profile, Topic, TopicId, TravelMode } from "./types";
import { clamp, distanceM } from "./util";

const SHORTLIST_SIZE = 16;
const SHOWN = 8;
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
}

interface Candidate {
  area: ZipArea;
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

/** Every ZIP code in the city, scored on the two things known without asking anyone: rent and distance. */
function allCandidates(input: SuggestInput): Candidate[] {
  const reference = input.rentMax ?? cityRent(input.city) ?? 3000;
  const weight = (id: TopicId) => (input.priorities.includes(id) ? 2 : 1);
  return zipAreas(input.city).map((area) => {
    const distanceKm = input.office
      ? distanceM(area.lat, area.lng, input.office.lat, input.office.lng) / 1000
      : null;
    const quickest = distanceKm === null ? null : fastestEstimate(distanceKm, input.modes);
    const commuteMinutes = quickest?.minutes ?? null;
    const commuteMode = quickest?.mode ?? null;
    const overBudget = input.rentMax && area.rent > input.rentMax ? area.rent - input.rentMax : 0;
    const overCommute = commuteMinutes !== null && commuteMinutes > input.maxMinutes ? commuteMinutes - input.maxMinutes : 0;
    let total = rentFit(area.rent, reference) * weight("rent");
    let weights = weight("rent");
    if (commuteMinutes !== null) {
      total += (curve(commuteMinutes, COMMUTE_CURVE) - (overCommute > 0 ? 8 : 0)) * weight("commute");
      weights += weight("commute");
    }
    const prelim = total / weights - overrunPenalty(overBudget, input.rentMax, overCommute);
    return { area, commuteMinutes, commuteMode, distanceKm, overBudget, overCommute, prelim };
  });
}

function shortlist(input: SuggestInput): { candidates: Candidate[]; total: number; fitting: number; relaxed: boolean } {
  const all = allCandidates(input);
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
      ? (a: Candidate, b: Candidate) => a.area.rent - b.area.rent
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
    bedrooms: 1,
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
            routed: false,
            summary: null,
            distanceKm: Math.round((candidate.distanceKm ?? 0) * 10) / 10,
          };
    // No reports at all across an area this size means the sample point missed the data
    // (water, an airport, a boundary), not that the area is crime-free. Leave it ungraded.
    const crime = crimes[index]?.nearby === 0 ? null : crimes[index];
    const topics: Topic[] = [
      commuteTopic(trip, profile),
      rentTopic(rentSeriesFor(input.city, candidate.area.zip), geo, profile, noUnit),
      crime ? safetyTopic(crime, geo) : failed("safety"),
      neighborhoodTopic(geo, places ? places[index] : null, null),
    ];
    return {
      zip: candidate.area.zip,
      name: candidate.area.name ?? `ZIP code ${candidate.area.zip}`,
      lat: candidate.area.lat,
      lng: candidate.area.lng,
      rent: candidate.area.rent,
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
  const { candidates, total, fitting, relaxed } = shortlist(input);
  const areas = await grade(input, candidates);
  // Sorted by commute or rent, the shortlist is already in order.
  if (!input.sort || input.sort === "match") areas.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return { areas: areas.slice(0, SHOWN), total, fitting, relaxed };
}

/** Grade specific ZIP codes against the same criteria, for comparing two suggestions side by side. */
export async function gradeAreas(input: SuggestInput, zips: string[]): Promise<AreaSuggestion[]> {
  const all = allCandidates(input);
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

/** Links to current rental listings in a ZIP code on outside sites. Stoop does not hold listings itself. */
export function listingLinks(city: CityId, zip: string, rentMax: number | null): { label: string; url: string }[] {
  const craigslist = {
    nyc: "newyork",
    sf: "sfbay",
    chicago: "chicago",
    boston: "boston",
    philly: "philadelphia",
    pittsburgh: "pittsburgh",
  }[city];
  const price = rentMax ? `&max_price=${rentMax}` : "";
  return [
    { label: "Zillow", url: `https://www.zillow.com/homes/for_rent/${zip}_rb/` },
    {
      label: "Craigslist",
      url: `https://${craigslist}.craigslist.org/search/apa?postal=${zip}&search_distance=1${price}`,
    },
  ];
}
