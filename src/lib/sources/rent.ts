// Typical asking rent and home value by ZIP code, from Zillow Research.
// data/rent.json is rebuilt monthly by scripts/fetch-rent.mjs (see .github/workflows/refresh-rent.yml).

import rentData from "../../../data/rent.json";
import type { CityId, RentSeries } from "../types";
import { distanceM } from "../util";

interface RentFile {
  updated: string;
  months: { rent: string[]; value: string[] };
  zips: Record<
    string,
    {
      city: string;
      rent: (number | null)[] | null;
      value: (number | null)[] | null;
      lat?: number;
      lng?: number;
      population?: number;
      landSqM?: number;
      name?: string | null;
    }
  >;
  cities: Record<string, { rent?: (number | null)[]; value?: (number | null)[] }>;
}

const data = rentData as unknown as RentFile;

function pair(months: string[], values: (number | null)[] | null | undefined): [string, number][] {
  if (!values) return [];
  const series: [string, number][] = [];
  values.forEach((value, index) => {
    if (value !== null) series.push([months[index], value]);
  });
  return series;
}

/** The date the Zillow figures were last rebuilt, e.g. "2026-12-30". */
export const rentDataUpdated = data.updated;

export function rentSeriesFor(city: CityId, zip: string | null): RentSeries | null {
  const entry = zip ? data.zips[zip] : undefined;
  const cityEntry = data.cities[city];
  const rent = pair(data.months.rent, entry?.rent);
  const homeValue = pair(data.months.value, entry?.value);
  if (!zip || (rent.length === 0 && homeValue.length === 0)) return null;
  return {
    zip,
    rent,
    homeValue,
    cityRent: pair(data.months.rent, cityEntry?.rent),
    cityHomeValue: pair(data.months.value, cityEntry?.value),
  };
}

export interface ZipArea {
  zip: string;
  city: CityId;
  /** Neighbourhood at the middle of the ZIP code, when one was found. */
  name: string | null;
  /** A point inside the ZIP code (the Census "internal point"). */
  lat: number;
  lng: number;
  population: number;
  landSqM: number;
  /** Latest typical asking rent. */
  rent: number;
}

function lastValue(values: (number | null)[] | null | undefined): number | null {
  if (!values) return null;
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] !== null) return values[i];
  }
  return null;
}

/** Every ZIP code in a city that has a rent figure and a known location. */
export function zipAreas(city: CityId): ZipArea[] {
  const areas: ZipArea[] = [];
  for (const [zip, entry] of Object.entries(data.zips)) {
    const rent = lastValue(entry.rent);
    if (entry.city !== city || rent === null || !entry.lat || !entry.lng || !entry.population || !entry.landSqM) continue;
    areas.push({
      zip,
      city,
      name: entry.name ?? null,
      lat: entry.lat,
      lng: entry.lng,
      population: entry.population,
      landSqM: entry.landSqM,
      rent,
    });
  }
  return areas;
}

/** Latest typical asking rent across the whole city. */
export function cityRent(city: CityId): number | null {
  return lastValue(data.cities[city]?.rent);
}

/**
 * Rent for an address. Some ZIP codes cover a single building or a business district and
 * have no Zillow figure, so this falls back to the nearest ZIP code within a mile that
 * does. The series' `zip` says which one was used.
 */
export function rentSeriesNear(city: CityId, zip: string | null, lat: number, lng: number): RentSeries | null {
  const own = rentSeriesFor(city, zip);
  if (own && own.rent.length > 0) return own;
  let best: { zip: string; distance: number } | null = null;
  for (const area of zipAreas(city)) {
    const distance = distanceM(lat, lng, area.lat, area.lng);
    if (distance <= 1600 && (!best || distance < best.distance)) best = { zip: area.zip, distance };
  }
  return best ? rentSeriesFor(city, best.zip) : own;
}
