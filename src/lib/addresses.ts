// Completes an address while it is being typed.
//
// New York: the city's own address search (GeoSearch), which returns real house numbers
// and the borough each one is in.
// Every other city: the house number as typed plus a street name from data/streets.json,
// matched in memory, so it answers instantly and never waits on an outside service. The
// number is not checked here; the geocoder does that when the address is looked up.
//
// Server only: data/streets.json is about 350 KB and must not reach the browser.

import streetData from "../../data/streets.json";
import { getJson } from "./sources/http";
import type { CityId } from "./types";
import { titleCase } from "./util";

export interface AddressSuggestion {
  /** What goes in the address box when this is picked. */
  value: string;
  /** The line shown in the list. */
  primary: string;
  /** A quieter note beside it, such as the borough. */
  secondary: string | null;
}

const MAX_SUGGESTIONS = 6;

// Spellings that mean the same thing, so "1390 market st" finds "Market Street".
const SHORT: Record<string, string> = {
  street: "st",
  avenue: "ave",
  av: "ave",
  boulevard: "blvd",
  drive: "dr",
  road: "rd",
  place: "pl",
  court: "ct",
  lane: "ln",
  terrace: "ter",
  parkway: "pkwy",
  highway: "hwy",
  square: "sq",
  north: "n",
  south: "s",
  east: "e",
  west: "w",
  saint: "st",
  mount: "mt",
  junior: "jr",
};
const DIRECTIONS = new Set(["n", "s", "e", "w"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[.'’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** One spelling per word: "Street" and "St" both become "st", "20th" becomes "20". */
function canonical(word: string): string {
  return SHORT[word] ?? word.replace(/^(\d+)(st|nd|rd|th)$/, "$1");
}

interface Street {
  name: string;
  /** Number of road segments with this name: long streets rank above short ones. */
  weight: number;
  raw: string[];
  canon: string[];
}

const indexes = new Map<string, Street[]>();

function streetsOf(city: CityId): Street[] {
  let index = indexes.get(city);
  if (!index) {
    const list = (streetData.cities as unknown as Record<string, [string, number][]>)[city] ?? [];
    index = list.map(([name, weight]) => {
      const raw = words(name);
      return { name, weight, raw, canon: raw.map(canonical) };
    });
    indexes.set(city, index);
  }
  return index;
}

/**
 * Where in a street name the typed words match, or -1. Every typed word but the last must
 * be a whole word of the name; the last may be the start of one, since it is still being typed.
 */
function matchStart(street: Street, typed: string[]): number {
  const last = typed.length - 1;
  for (let start = 0; start + typed.length <= street.raw.length; start++) {
    let matches = true;
    for (let i = 0; i < last && matches; i++) {
      matches = canonical(typed[i]) === street.canon[start + i];
    }
    if (!matches) continue;
    const word = typed[last];
    if (street.raw[start + last].startsWith(word) || street.canon[start + last].startsWith(canonical(word))) {
      return start;
    }
  }
  return -1;
}

/** "1390 mar" -> "1390 Market Street", "1390 Marina Boulevard", ... from the city's street list. */
export function completeStreet(city: CityId, text: string): AddressSuggestion[] {
  // Anything after a comma is a unit or a city, so the street is already finished.
  const parsed = /^\s*(\d[\da-z-]*(?:\s+1\/2)?)\s+([^,]+)$/i.exec(text);
  if (!parsed) return [];
  const number = parsed[1].replace(/\s+/g, " ");
  const typed = words(parsed[2]);
  if (typed.length === 0) return [];

  const found: { street: Street; rank: number }[] = [];
  for (const street of streetsOf(city)) {
    const start = matchStart(street, typed);
    if (start < 0) continue;
    // "wacker" should find "South Wacker Drive" almost as readily as a name that starts with it.
    const rank = start === 0 ? 0 : start === 1 && DIRECTIONS.has(street.canon[0]) ? 1 : 2;
    found.push({ street, rank });
  }
  found.sort((a, b) => a.rank - b.rank || b.street.weight - a.street.weight || a.street.name.localeCompare(b.street.name));
  return found.slice(0, MAX_SUGGESTIONS).map(({ street }) => {
    const value = `${number} ${street.name}`;
    return { value, primary: value, secondary: null };
  });
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** "350 5 AVENUE" -> "350 5th Avenue". The city writes numbered streets without the ending. */
export function readableNycAddress(name: string): string {
  return titleCase(name)
    .split(" ")
    .map((word, index) => (index > 0 && /^\d+$/.test(word) ? ordinal(Number(word)) : word))
    .join(" ");
}

interface GeoSearchAutocomplete {
  features: {
    geometry: { coordinates: [number, number] };
    properties: { name?: string; housenumber?: string; borough?: string };
  }[];
}

async function nycAddresses(text: string): Promise<AddressSuggestion[]> {
  const url = `https://geosearch.planninglabs.nyc/v2/autocomplete?size=12&text=${encodeURIComponent(text)}`;
  const data = await getJson<GeoSearchAutocomplete>(url, { timeoutMs: 4000 });
  // The same building is often listed twice, once with an abbreviated street ("120 B'WAY").
  // Keep one entry per house number at each point: the one with the longest name.
  const byPlace = new Map<string, { name: string; borough: string }>();
  for (const feature of data.features) {
    const { name, housenumber, borough } = feature.properties;
    if (!name || !housenumber || !borough) continue;
    const [lng, lat] = feature.geometry.coordinates;
    const key = `${housenumber}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
    const kept = byPlace.get(key);
    if (!kept || name.length > kept.name.length) byPlace.set(key, { name, borough });
  }
  // The service ranks "350 54 STREET" above "350 5 AVENUE" for "350 5th". Put streets whose
  // words match what was typed exactly ahead of ones that only start the same way.
  const typed = words(text).slice(1).map(canonical);
  const exact = ({ name }: { name: string }) => {
    const street = words(name).slice(1).map(canonical);
    return typed.length > 0 && typed.every((word, index) => street[index] === word) ? 0 : 1;
  };
  const ranked = [...byPlace.values()].sort((a, b) => exact(a) - exact(b));

  const seen = new Set<string>();
  const suggestions: AddressSuggestion[] = [];
  for (const { name, borough } of ranked) {
    const primary = readableNycAddress(name);
    const value = `${primary}, ${borough}`;
    if (seen.has(value)) continue;
    seen.add(value);
    suggestions.push({ value, primary, secondary: borough });
    if (suggestions.length === MAX_SUGGESTIONS) break;
  }
  return suggestions;
}

/** Suggestions for a partly typed address. Empty until it starts with a house number. */
export async function suggestAddresses(city: CityId, text: string): Promise<AddressSuggestion[]> {
  const query = text.trim();
  if (query.length < 3 || !/^\d/.test(query)) return [];
  return city === "nyc" ? nycAddresses(query) : completeStreet(city, query);
}
