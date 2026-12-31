// OpenStreetMap, queried through the public Overpass API (free, no key).
// Used for what is near an address (food, shops, parks, transit, bars) and for the
// heights of neighbouring buildings, which the sunlight estimate needs.
//
// The public Overpass servers are shared and sometimes busy, so each query is tried
// against several of them in turn.

import type { NearbyPlaces, Place } from "../types";
import { distanceM, num } from "../util";
import { UpstreamError } from "./http";

const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

interface Element {
  type: "node" | "way" | "relation" | "count";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string>;
}

async function overpass(query: string): Promise<Element[]> {
  let lastError: unknown;
  for (const endpoint of ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "stoop/0.1 (address report)",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(35_000),
      });
      if (!response.ok) throw new UpstreamError(`${new URL(endpoint).host} returned ${response.status}`);
      const data = (await response.json()) as { elements?: Element[]; remark?: string };
      // A timed-out query still answers 200, with a remark and no elements.
      if (data.remark && !data.elements?.length) throw new UpstreamError(data.remark);
      return data.elements ?? [];
    } catch (error) {
      lastError = error;
    }
  }
  throw new UpstreamError(`OpenStreetMap is busy right now (${(lastError as Error)?.message ?? "no response"})`);
}

export const PLACES_RADIUS_M = 800;

function kindOf(tags: Record<string, string>): Place["kind"] | null {
  const { amenity, shop, leisure, railway, highway, station } = tags;
  if (amenity === "restaurant") return "restaurant";
  if (amenity === "cafe") return "cafe";
  if (amenity === "bar" || amenity === "pub" || amenity === "nightclub") return "bar";
  if (amenity === "pharmacy") return "pharmacy";
  if (shop === "supermarket") return "supermarket";
  if (shop === "laundry") return "laundry";
  if (leisure === "park") return "park";
  if (railway === "station" || railway === "tram_stop" || station === "subway") return "station";
  if (highway === "bus_stop") return "bus";
  return null;
}

/** Everything of interest within a 10-minute walk, nearest first. */
export async function nearbyPlaces(lat: number, lng: number): Promise<NearbyPlaces> {
  const around = `(around:${PLACES_RADIUS_M},${lat},${lng})`;
  const query = `[out:json][timeout:30];(
    nwr${around}[amenity~"^(restaurant|cafe|bar|pub|nightclub|pharmacy)$"];
    nwr${around}[shop~"^(supermarket|laundry)$"];
    nwr${around}[leisure=park][name];
    nwr${around}[railway~"^(station|tram_stop)$"];
    node(around:400,${lat},${lng})[highway=bus_stop];
  );out center tags 1500;`;
  const elements = await overpass(query);

  const places: Place[] = [];
  const seenStations = new Set<string>();
  for (const element of elements) {
    const tags = element.tags ?? {};
    const kind = kindOf(tags);
    const pointLat = element.lat ?? element.center?.lat;
    const pointLng = element.lon ?? element.center?.lon;
    if (!kind || pointLat === undefined || pointLng === undefined) continue;
    if (kind === "station") {
      // Skip disused stations, and count a station mapped once per line only once.
      if (tags.disused === "yes" || tags.abandoned === "yes" || tags.railway === "disused") continue;
      const key = (tags.name ?? String(element.id)).toLowerCase();
      if (seenStations.has(key)) continue;
      seenStations.add(key);
    }
    places.push({
      kind,
      name: tags.name ?? null,
      lat: pointLat,
      lng: pointLng,
      distanceM: Math.round(distanceM(lat, lng, pointLat, pointLng)),
    });
  }
  places.sort((a, b) => a.distanceM - b.distanceM);
  return { radiusM: PLACES_RADIUS_M, places };
}

export interface NeighbourBuilding {
  /** Outline as [metres east, metres north] of the address. */
  outline: [number, number][];
  heightM: number;
}

export const BUILDINGS_RADIUS_M = 220;
const STOREY_M = 3.2;

function heightOf(tags: Record<string, string>): number {
  const raw = tags.height ?? tags["building:height"];
  if (raw) {
    const value = num(raw.replace(/[^\d.]/g, ""));
    if (value) return /'|ft|feet/.test(raw) ? value * 0.3048 : value;
  }
  const levels = num(tags["building:levels"]);
  if (levels) return levels * STOREY_M;
  // No height recorded: assume a three-story building.
  return 3 * STOREY_M;
}

/** Outlines and heights of the buildings around a point, in metres relative to it. */
export async function neighbourBuildings(lat: number, lng: number): Promise<NeighbourBuilding[]> {
  const query = `[out:json][timeout:30];way(around:${BUILDINGS_RADIUS_M},${lat},${lng})[building];out tags geom 2500;`;
  const elements = await overpass(query);
  const metresPerDegLat = 111_320;
  const metresPerDegLng = 111_320 * Math.cos((lat * Math.PI) / 180);
  const buildings: NeighbourBuilding[] = [];
  for (const element of elements) {
    if (!element.geometry || element.geometry.length < 3) continue;
    buildings.push({
      outline: element.geometry.map((p) => [
        Math.round((p.lon - lng) * metresPerDegLng * 10) / 10,
        Math.round((p.lat - lat) * metresPerDegLat * 10) / 10,
      ]),
      heightM: Math.round(heightOf(element.tags ?? {}) * 10) / 10,
    });
  }
  return buildings;
}

export interface PlaceSummary {
  /** Restaurants and cafes within the radius. */
  food: number;
  supermarket: { distanceM: number; name: string | null } | null;
  pharmacy: { distanceM: number; name: string | null } | null;
  park: { distanceM: number; name: string | null } | null;
  station: { distanceM: number; name: string | null } | null;
  laundry: { distanceM: number; name: string | null } | null;
}

/** Boil a list of nearby places down to what the neighbourhood grade needs. */
export function summarisePlaces(places: Place[]): PlaceSummary {
  const nearest = (kind: Place["kind"]) => {
    const place = places.find((p) => p.kind === kind);
    return place ? { distanceM: place.distanceM, name: place.name } : null;
  };
  return {
    food: places.filter((p) => p.kind === "restaurant" || p.kind === "cafe").length,
    supermarket: nearest("supermarket"),
    pharmacy: nearest("pharmacy"),
    park: nearest("park"),
    station: nearest("station"),
    laundry: nearest("laundry"),
  };
}

/**
 * The same summary for many points in ONE request, used when ranking areas. Restaurants
 * are only counted (asking for each one around a dozen points would be megabytes), while
 * the sparse things (supermarkets, pharmacies, parks, stations) come back in full.
 */
export async function summariseAround(points: { lat: number; lng: number }[]): Promise<PlaceSummary[]> {
  if (points.length === 0) return [];
  const around = (p: { lat: number; lng: number }) => `(around:${PLACES_RADIUS_M},${p.lat},${p.lng})`;
  const counts = points
    .map((p) => `nwr${around(p)}[amenity~"^(restaurant|cafe)$"];out count;`)
    .join("\n");
  const sparse = points
    .map(
      (p) =>
        `nwr${around(p)}[shop=supermarket];nwr${around(p)}[amenity=pharmacy];nwr${around(p)}[leisure=park][name];nwr${around(p)}[railway~"^(station|tram_stop)$"];`,
    )
    .join("\n");
  const elements = await overpass(`[out:json][timeout:45];\n${counts}\n(${sparse});out center tags 6000;`);

  const foodCounts = elements.filter((e) => e.type === "count").map((e) => num(e.tags?.total) ?? 0);
  const located: { kind: Place["kind"]; name: string | null; lat: number; lng: number }[] = [];
  for (const element of elements) {
    if (element.type === "count") continue;
    const tags = element.tags ?? {};
    const kind = kindOf(tags);
    const lat = element.lat ?? element.center?.lat;
    const lng = element.lon ?? element.center?.lon;
    if (!kind || lat === undefined || lng === undefined) continue;
    if (kind === "station" && (tags.disused === "yes" || tags.abandoned === "yes")) continue;
    located.push({ kind, name: tags.name ?? null, lat, lng });
  }
  return points.map((point, index) => {
    const places: Place[] = located
      .map((item) => ({ ...item, distanceM: Math.round(distanceM(point.lat, point.lng, item.lat, item.lng)) }))
      .filter((item) => item.distanceM <= PLACES_RADIUS_M)
      .sort((a, b) => a.distanceM - b.distanceM);
    return { ...summarisePlaces(places), food: foodCounts[index] ?? 0 };
  });
}
