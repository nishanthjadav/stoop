// Turns what the user typed into a point, a ZIP code and a census tract.
//
// 1. US Census geocoder (free, no key) for the point and ZIP.
// 2. If the Census has no match: NYC GeoSearch for New York, OpenStreetMap Nominatim elsewhere.
// 3. Census TIGERweb for the tract the point falls in, with its 2020 population and land area.

import { CITIES } from "../cities/meta";
import type { CityId, Geo, Tract } from "../types";
import { titleCase } from "../util";
import { getJson } from "./http";

export class GeocodeError extends Error {
  constructor(
    public readonly code: "not-found" | "outside-city" | "empty",
    message: string,
  ) {
    super(message);
    this.name = "GeocodeError";
  }
}

/** "214 Example Street" from "214 Example Street, Apt 5C". Geocoders match the building, not the unit. */
export function stripUnit(input: string): string {
  return input
    .replace(/[,\s]+(apt\.?|apartment|unit|suite|ste\.?|fl\.?|floor|#)\s*[\w-]+/gi, "")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .trim();
}

function oneLine(city: CityId, input: string): string {
  const meta = CITIES[city];
  const street = stripUnit(input);
  const mentionsState = new RegExp(`\\b${meta.state}\\b`, "i").test(street);
  return mentionsState ? street : `${street}, ${meta.geocodeSuffix}`;
}

interface Point {
  label: string;
  lat: number;
  lng: number;
  zip: string | null;
}

interface CensusLocations {
  result: {
    addressMatches: {
      matchedAddress: string;
      coordinates: { x: number; y: number };
      addressComponents: { zip?: string };
    }[];
  };
}

async function census(address: string): Promise<Point | null> {
  const url =
    "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=" +
    encodeURIComponent(address);
  const data = await getJson<CensusLocations>(url, { timeoutMs: 20_000 });
  const match = data.result.addressMatches[0];
  if (!match) return null;
  // "350 5TH AVE, NEW YORK, NY, 10118" -> "350 5th Ave"
  const street = match.matchedAddress.split(",")[0];
  return {
    label: titleCase(street),
    lat: match.coordinates.y,
    lng: match.coordinates.x,
    zip: match.addressComponents.zip ?? null,
  };
}

interface GeoSearch {
  features: {
    geometry: { coordinates: [number, number] };
    properties: { name?: string; postalcode?: string };
  }[];
}

const STREET_FILLER = new Set([
  "street", "st", "avenue", "ave", "av", "road", "rd", "boulevard", "blvd", "place", "pl", "drive", "dr",
  "lane", "ln", "court", "ct", "parkway", "pkwy", "terrace", "ter", "east", "west", "north", "south",
  "e", "w", "n", "s", "the",
]);

/** House number and the distinctive words of a street name, for checking a fuzzy match. */
function addressKey(text: string): { number: string; words: string[] } {
  const tokens = text
    .toLowerCase()
    .split(",")[0]
    .replace(/(\d+)(st|nd|rd|th)\b/g, "$1")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return {
    number: tokens[0] ?? "",
    words: tokens.slice(1).filter((token) => !STREET_FILLER.has(token)),
  };
}

/** True when a geocoder's answer is the same house number on the same street the user typed. */
export function sameAddress(typed: string, found: string): boolean {
  const a = addressKey(typed);
  const b = addressKey(found);
  if (!/^\d/.test(a.number) || a.number !== b.number || a.words.length === 0) return false;
  const foundText = b.words.join("");
  return a.words.every((word) => foundText.includes(word));
}

/**
 * NYC's own geocoder. It knows the boroughs, so "85 McClellan Street" finds the Bronx.
 * It also guesses when nothing matches, so the answer is checked against what was typed.
 */
async function nycGeoSearch(address: string): Promise<Point | null> {
  const url = `https://geosearch.planninglabs.nyc/v2/search?size=1&text=${encodeURIComponent(address)}`;
  const data = await getJson<GeoSearch>(url, { timeoutMs: 15_000 });
  const feature = data.features[0];
  const name = feature?.properties.name;
  if (!feature || !name || !sameAddress(address, name)) return null;
  const [lng, lat] = feature.geometry.coordinates;
  return { label: titleCase(name), lat, lng, zip: feature.properties.postalcode ?? null };
}

interface NominatimResult {
  lat: string;
  lon: string;
  addresstype?: string;
  address?: { house_number?: string; road?: string; postcode?: string };
}

async function nominatim(address: string): Promise<Point | null> {
  const url =
    "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=us&limit=1&q=" +
    encodeURIComponent(address);
  const data = await getJson<NominatimResult[]>(url, { timeoutMs: 15_000 });
  const hit = data[0];
  if (!hit?.address?.road) return null;
  const street = [hit.address.house_number, hit.address.road].filter(Boolean).join(" ");
  return {
    label: street,
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    zip: hit.address.postcode?.slice(0, 5) ?? null,
  };
}

interface TigerResponse {
  features?: { attributes: { GEOID: string; POP100: number; AREALAND: number } }[];
}

/** The 2020 census tract containing a point. Null if the census service is unavailable. */
export async function tractAt(lat: number, lng: number): Promise<Tract | null> {
  const url =
    "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Tracts_Blocks/MapServer/10/query" +
    `?geometry=${lng},${lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects` +
    "&outFields=GEOID,POP100,AREALAND&returnGeometry=false&f=json";
  try {
    const data = await getJson<TigerResponse>(url, { timeoutMs: 20_000 });
    const tract = data.features?.[0]?.attributes;
    if (!tract || !tract.AREALAND) return null;
    return { geoid: tract.GEOID, population: tract.POP100, landSqM: tract.AREALAND };
  } catch {
    return null;
  }
}

/** A point only: used for the office address, which may be outside the report's city. */
export async function geocodePoint(city: CityId, input: string): Promise<Point | null> {
  const text = input.trim();
  if (!text) return null;
  const address = oneLine(city, text);
  // New York's own geocoder goes first because it resolves boroughs; the Census goes first elsewhere.
  const attempts: (() => Promise<Point | null>)[] =
    city === "nyc"
      ? [() => nycGeoSearch(stripUnit(text)), () => census(address)]
      : [() => census(address), () => nominatim(address)];
  let failures = 0;
  for (const attempt of attempts) {
    try {
      const point = await attempt();
      if (point) return point;
    } catch {
      failures++;
    }
  }
  // "No match" is only trustworthy if at least one geocoder actually answered.
  if (failures === attempts.length) throw new Error("No address lookup service responded.");
  return null;
}

export async function geocode(city: CityId, input: string): Promise<Geo> {
  const text = input.trim();
  if (!text) throw new GeocodeError("empty", "Type an address to look up.");
  const meta = CITIES[city];
  const point = await geocodePoint(city, text);
  if (!point) {
    throw new GeocodeError(
      "not-found",
      `We couldn't find "${text}" in ${meta.name}. Check the street number and spelling.`,
    );
  }
  const { south, north, west, east } = meta.bounds;
  if (point.lat < south || point.lat > north || point.lng < west || point.lng > east) {
    throw new GeocodeError(
      "outside-city",
      `"${text}" was found outside ${meta.name}. Pick the right city next to the address.`,
    );
  }
  const tract = await tractAt(point.lat, point.lng);
  // Geocoders shout in capitals ("MCCLELLAN"). If the user typed mixed case ("McClellan"), theirs reads better.
  const typed = stripUnit(text).split(",")[0].trim();
  const label = /[a-z]/.test(typed) && /[A-Z]/.test(typed) && sameAddress(typed, point.label) ? typed : point.label;
  return {
    city,
    input: text,
    label,
    lat: point.lat,
    lng: point.lng,
    zip: point.zip,
    tract,
    ids: {},
    neighborhood: null,
  };
}
