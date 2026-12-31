import type { CityId } from "../types";

export interface CityMeta {
  id: CityId;
  name: string;
  /** Appended to what the user types when geocoding. */
  geocodeSuffix: string;
  state: string;
  /** Resident population, 2020 census. */
  population: number;
  /** Land area in square miles. */
  landSqMi: number;
  center: { lat: number; lng: number };
  /** Rough bounds, used to reject addresses geocoded outside the city. */
  bounds: { south: number; north: number; west: number; east: number };
  /** Name Zillow uses for the city in its research files. */
  zillowCity: string;
  /** What locals call the rail system, used in copy. */
  transitName: string;
  /** IANA time zone, for showing clock times. */
  timeZone: string;
}

export const CITIES: Record<CityId, CityMeta> = {
  nyc: {
    id: "nyc",
    name: "New York",
    geocodeSuffix: "New York, NY",
    state: "NY",
    population: 8_804_190,
    landSqMi: 300.5,
    center: { lat: 40.7128, lng: -74.006 },
    bounds: { south: 40.49, north: 40.92, west: -74.27, east: -73.68 },
    zillowCity: "New York",
    transitName: "subway",
    timeZone: "America/New_York",
  },
  sf: {
    id: "sf",
    name: "San Francisco",
    geocodeSuffix: "San Francisco, CA",
    state: "CA",
    population: 873_965,
    landSqMi: 46.9,
    center: { lat: 37.7749, lng: -122.4194 },
    bounds: { south: 37.7, north: 37.84, west: -122.53, east: -122.35 },
    zillowCity: "San Francisco",
    transitName: "Muni and BART",
    timeZone: "America/Los_Angeles",
  },
  chicago: {
    id: "chicago",
    name: "Chicago",
    geocodeSuffix: "Chicago, IL",
    state: "IL",
    population: 2_746_388,
    landSqMi: 227.7,
    center: { lat: 41.8781, lng: -87.6298 },
    bounds: { south: 41.64, north: 42.03, west: -87.95, east: -87.52 },
    zillowCity: "Chicago",
    transitName: "the L",
    timeZone: "America/Chicago",
  },
  boston: {
    id: "boston",
    name: "Boston",
    geocodeSuffix: "Boston, MA",
    state: "MA",
    population: 675_647,
    landSqMi: 48.3,
    center: { lat: 42.3601, lng: -71.0589 },
    bounds: { south: 42.22, north: 42.4, west: -71.2, east: -70.98 },
    zillowCity: "Boston",
    transitName: "the T",
    timeZone: "America/New_York",
  },
  philly: {
    id: "philly",
    name: "Philadelphia",
    geocodeSuffix: "Philadelphia, PA",
    state: "PA",
    population: 1_603_797,
    landSqMi: 134.4,
    center: { lat: 39.9526, lng: -75.1652 },
    bounds: { south: 39.86, north: 40.14, west: -75.29, east: -74.95 },
    zillowCity: "Philadelphia",
    transitName: "SEPTA",
    timeZone: "America/New_York",
  },
  pittsburgh: {
    id: "pittsburgh",
    name: "Pittsburgh",
    geocodeSuffix: "Pittsburgh, PA",
    state: "PA",
    population: 302_971,
    landSqMi: 55.4,
    center: { lat: 40.4406, lng: -79.9959 },
    bounds: { south: 40.36, north: 40.51, west: -80.1, east: -79.86 },
    zillowCity: "Pittsburgh",
    transitName: "the T and buses",
    timeZone: "America/New_York",
  },
};

export const CITY_ORDER: CityId[] = ["nyc", "sf", "boston", "chicago", "philly", "pittsburgh"];

export function isCityId(value: unknown): value is CityId {
  return typeof value === "string" && value in CITIES;
}

/** People per square mile across the whole city. */
export function cityDensity(city: CityId): number {
  const meta = CITIES[city];
  return meta.population / meta.landSqMi;
}
