// Assembles a full report for one address.
//
// Each piece of data is loaded by its own cached function, so:
//   - the same address opened twice within a day does not hit the public APIs again;
//   - one slow or failing source only affects its own topic, and is retried next time
//     (a function that throws is not cached).
// Nothing is stored city-wide: every query asks only for records near this address.

import "server-only";
import { cacheLife } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ADAPTERS } from "./cities";
import { CITIES } from "./cities/meta";
import { commute } from "./commute";
import { overallScore, verdict } from "./scoring";
import { GeocodeError, geocode } from "./sources/geocode";
import { ratedFoodNearby, serverKey } from "./sources/google";
import { marketEnabled, marketRents } from "./listings/market";
import { BEDROOM_LABELS } from "./constants";
import { rentForSize } from "./rent-by-size";
import { bikeShareNear } from "./sources/bikeshare";
import { censusFor, censusSources } from "./sources/census-zip";
import { floodZone } from "./sources/flood";
import { foodInspectionsNear } from "./sources/food-inspections";
import { transportNoise } from "./sources/noise-map";
import { walkability } from "./sources/walkability";
import {
  nearbyPlaces,
  neighbourBuildings,
  summarisePlaces,
} from "./sources/overpass";
import { rentSeriesNear } from "./sources/rent";
import { sunHours } from "./sun";
import {
  buildingTopic,
  comingTopic,
  commuteTopic,
  failed,
  lightTopic,
  neighborhoodTopic,
  noiseTopic,
  rentTopic,
  safetyTopic,
} from "./topics";
import type {
  CityId,
  Facing,
  Geo,
  Profile,
  RentSeries,
  Report,
  Topic,
  TravelMode,
  UnitSettings,
} from "./types";

type GeoResult = { ok: true; geo: Geo } | { ok: false; message: string };

async function geoFor(city: CityId, address: string): Promise<GeoResult> {
  "use cache";
  cacheLife("days");
  try {
    const geo = await geocode(city, address);
    const adapter = ADAPTERS[city];
    const enriched = adapter.enrich ? await adapter.enrich(geo) : geo;
    // Some postal addresses carry the city's name but sit in a neighbouring town, where the
    // city's police, complaint, and permit records stop. Grading one would mislead.
    if (enriched.ids.outside) {
      return {
        ok: false,
        message: `That address is in ${enriched.ids.outside}, just outside the ${CITIES[city].name} city limits. Stoop only has records for addresses inside the city.`,
      };
    }
    return { ok: true, geo: enriched };
  } catch (error) {
    // "Not found" is an answer worth remembering; anything else should be retried.
    if (error instanceof GeocodeError)
      return { ok: false, message: error.message };
    throw error;
  }
}

async function crimeFor(geo: Geo) {
  "use cache";
  cacheLife("days");
  return ADAPTERS[geo.city].crime(geo);
}

async function noiseFor(geo: Geo) {
  "use cache";
  cacheLife("days");
  return ADAPTERS[geo.city].noise(geo);
}

async function buildingFor(geo: Geo) {
  "use cache";
  cacheLife("days");
  return ADAPTERS[geo.city].building(geo);
}

async function constructionFor(geo: Geo) {
  "use cache";
  cacheLife("days");
  return ADAPTERS[geo.city].construction(geo);
}

async function placesFor(lat: number, lng: number) {
  "use cache";
  cacheLife("weeks");
  return nearbyPlaces(lat, lng);
}

async function bikesFor(city: CityId, lat: number, lng: number) {
  "use cache";
  cacheLife("days");
  return bikeShareNear(city, lat, lng);
}

// The three federal map layers change yearly at most.
async function transportNoiseFor(lat: number, lng: number) {
  "use cache";
  cacheLife("weeks");
  return transportNoise(lat, lng);
}

async function floodFor(lat: number, lng: number) {
  "use cache";
  cacheLife("weeks");
  return floodZone(lat, lng);
}

async function walkabilityFor(lat: number, lng: number) {
  "use cache";
  cacheLife("weeks");
  return walkability(lat, lng);
}

async function foodInspectionsFor(city: CityId, lat: number, lng: number) {
  "use cache";
  cacheLife("days");
  return foodInspectionsNear(city, lat, lng);
}

async function ratedFoodFor(lat: number, lng: number) {
  "use cache";
  cacheLife("weeks");
  return ratedFoodNearby(lat, lng);
}

async function sunFor(
  city: CityId,
  lat: number,
  lng: number,
  floor: number,
  facing: Facing,
) {
  "use cache";
  cacheLife("weeks");
  const buildings = await neighbourBuildings(lat, lng);
  return sunHours({
    lat,
    lng,
    floor,
    facing,
    buildings,
    timeZone: CITIES[city].timeZone,
    year: new Date().getUTCFullYear(),
  });
}

async function commuteFor(
  city: CityId,
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  modes: TravelMode[],
) {
  "use cache";
  cacheLife("days");
  return commute(
    city,
    { lat: fromLat, lng: fromLng },
    { lat: toLat, lng: toLng },
    modes,
  );
}

type Settled<T> = { ok: true; value: T } | { ok: false };

/** How long a report waits for any one source before showing the rest without it. */
const SOURCE_DEADLINE_MS = 18_000;

function withDeadline<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("took longer than 18 seconds")),
      SOURCE_DEADLINE_MS,
    );
  });
  // The slow request keeps running and is cached when it finishes, so a reload gets it.
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await withDeadline(promise) };
  } catch (error) {
    // A render that Next.js abandons part-way is not a failed source: let it stop.
    unstable_rethrow(error);
    console.error("[stoop] a data source failed:", (error as Error).message);
    return { ok: false };
  }
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** The estimated asking rent for the wanted home size in the ZIP code a rent series is for. */
function sizedEstimate(
  city: CityId,
  series: RentSeries | null,
  bedrooms: number,
) {
  const typical = series?.rent.at(-1)?.[1];
  if (!series || !typical) return null;
  const sized = rentForSize(city, series.zip, typical, bedrooms);
  if (!sized) return null;
  const size = BEDROOM_LABELS[bedrooms].toLowerCase();
  return {
    rent: sized.rent,
    label: `Estimated rent, ${size}`,
    note:
      `Zillow's typical rent for all sizes, scaled by how a ${size} compares with all sizes ` +
      `${sized.from === "zip" ? `in ${series.zip}` : `across ${CITIES[city].name}`} in census data.`,
  };
}

function censusNote(zip: string) {
  const entry = censusFor(zip);
  if (!entry) return null;
  return {
    entry,
    survey: censusSources.survey.release.replace("-", " to "),
    hudYear: entry.hudYear ?? censusSources.hud.fiscalYear,
  };
}

export type ReportResult =
  { ok: true; report: Report } | { ok: false; message: string };

export async function buildReport(
  city: CityId,
  address: string,
  unit: UnitSettings,
  profile: Profile,
): Promise<ReportResult> {
  let located: GeoResult;
  try {
    located = await geoFor(city, address.trim());
  } catch {
    return {
      ok: false,
      message:
        "The address lookup service isn't responding. Try again in a minute.",
    };
  }
  if (!located.ok) return located;
  const geo = located.geo;
  const lat = round5(geo.lat);
  const lng = round5(geo.lng);
  const hasOffice = profile.officeLat !== null && profile.officeLng !== null;

  const [
    crime,
    noise,
    building,
    construction,
    places,
    rated,
    sun,
    trip,
    bikes,
    market,
    transport,
    flood,
    walk,
    inspections,
  ] = await Promise.all([
    settle(crimeFor(geo)),
    settle(noiseFor(geo)),
    settle(buildingFor(geo)),
    settle(constructionFor(geo)),
    settle(placesFor(lat, lng)),
    settle(serverKey() ? ratedFoodFor(lat, lng) : Promise.resolve(null)),
    settle(
      unit.floor && unit.facing
        ? sunFor(city, lat, lng, unit.floor, unit.facing)
        : Promise.resolve(null),
    ),
    settle(
      hasOffice
        ? commuteFor(
            city,
            lat,
            lng,
            profile.officeLat!,
            profile.officeLng!,
            profile.travelModes,
          )
        : Promise.resolve(null),
    ),
    settle(bikesFor(city, lat, lng)),
    settle(
      marketEnabled() && geo.zip ? marketRents(geo.zip) : Promise.resolve(null),
    ),
    settle(transportNoiseFor(lat, lng)),
    settle(floodFor(lat, lng)),
    settle(walkabilityFor(lat, lng)),
    settle(foodInspectionsFor(city, lat, lng)),
  ]);

  const rentSeries = rentSeriesNear(city, geo.zip, geo.lat, geo.lng);
  const nearby = places.ok ? places.value : null;
  const topics: Topic[] = [
    trip.ok ? commuteTopic(trip.value, profile) : failed("commute"),
    rentTopic(rentSeries, geo, profile, unit, {
      market: market.ok ? market.value : null,
      sized: sizedEstimate(city, rentSeries, profile.bedrooms),
      census: rentSeries ? censusNote(rentSeries.zip) : null,
    }),
    crime.ok ? safetyTopic(crime.value, geo) : failed("safety"),
    neighborhoodTopic(
      geo,
      nearby ? summarisePlaces(nearby.places) : null,
      rated.ok ? rated.value : null,
      {
        bikes: bikes.ok ? bikes.value : null,
        walk: walk.ok ? walk.value : null,
        food: inspections.ok ? inspections.value : null,
      },
    ),
    sun.ok ? lightTopic(sun.value, unit) : failed("light"),
    noise.ok
      ? noiseTopic(
          noise.value,
          nearby,
          geo,
          transport.ok ? transport.value : null,
        )
      : failed("noise"),
    building.ok
      ? buildingTopic(building.value, geo, flood.ok ? flood.value : null)
      : failed("building"),
    construction.ok ? comingTopic(construction.value, geo) : failed("coming"),
  ];

  return {
    ok: true,
    report: {
      geo,
      overall: overallScore(topics, profile.priorities),
      verdict: verdict(topics),
      topics,
      map: {
        stations: nearby
          ? nearby.places.filter((p) => p.kind === "station").slice(0, 12)
          : [],
        food: nearby
          ? nearby.places
              .filter((p) => p.kind === "restaurant" || p.kind === "cafe")
              .slice(0, 80)
          : [],
        projects:
          construction.ok && construction.value
            ? construction.value.projects
            : [],
      },
      rentSeries,
      unit,
    },
  };
}
