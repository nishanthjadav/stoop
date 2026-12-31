// Optional Google Maps Platform features. Everything here is switched off until a key is set:
//
//   GOOGLE_MAPS_SERVER_KEY              Routes API (door-to-door travel time) and Places API
//                                       (New) (restaurant ratings). Used only on the server.
//   NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY Maps Embed API (street photo) and Maps JavaScript API
//                                       (3D window view). Sent to the browser, so restrict it
//                                       to your site's address in the Google Cloud console.
//
// Run against a live key on 2026-12-30: travel times, restaurant ratings, and the 3D view
// work. Street photos inside the page need billing on the key (see ReportView.tsx).

import type { CityId, CommuteResult, TravelMode } from "../types";
import { getJson } from "./http";

export function serverKey(): string | null {
  return process.env.GOOGLE_MAPS_SERVER_KEY || null;
}

export function browserKey(): string | null {
  return process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY || null;
}

const GOOGLE_MODE: Record<TravelMode, string> = {
  transit: "TRANSIT",
  bike: "BICYCLE",
  walk: "WALK",
  car: "DRIVE",
};

// 8:30am local time (standard time) expressed as a UTC hour, for a typical morning departure.
const MORNING_UTC_HOUR: Record<CityId, number> = {
  nyc: 13.5,
  boston: 13.5,
  philly: 13.5,
  pittsburgh: 13.5,
  chicago: 14.5,
  sf: 16.5,
};

/** The next Tuesday at about 8:30am local time, as an RFC 3339 timestamp. */
function nextWeekdayMorning(city: CityId, now: Date): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  do {
    date.setUTCDate(date.getUTCDate() + 1);
  } while (date.getUTCDay() !== 2);
  const hour = MORNING_UTC_HOUR[city];
  date.setUTCHours(Math.floor(hour), (hour % 1) * 60, 0, 0);
  return date.toISOString();
}

interface RoutesResponse {
  routes?: {
    duration?: string;
    distanceMeters?: number;
    legs?: {
      steps?: {
        travelMode?: string;
        transitDetails?: { transitLine?: { nameShort?: string; name?: string } };
      }[];
    }[];
  }[];
}

export async function routeCommute(
  city: CityId,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: TravelMode,
): Promise<CommuteResult | null> {
  const key = serverKey();
  if (!key) return null;
  const body: Record<string, unknown> = {
    origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
    destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
    travelMode: GOOGLE_MODE[mode],
  };
  if (mode === "transit" || mode === "car") body.departureTime = nextWeekdayMorning(city, new Date());
  if (mode === "car") body.routingPreference = "TRAFFIC_AWARE";
  const data = await getJson<RoutesResponse>("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "routes.duration,routes.distanceMeters,routes.legs.steps.travelMode,routes.legs.steps.transitDetails.transitLine.nameShort,routes.legs.steps.transitDetails.transitLine.name",
    },
  });
  const route = data.routes?.[0];
  const seconds = route?.duration ? Number(route.duration.replace("s", "")) : NaN;
  if (!route || !Number.isFinite(seconds)) return null;

  let summary: string | null = null;
  if (mode === "transit") {
    const lines = (route.legs ?? [])
      .flatMap((leg) => leg.steps ?? [])
      .filter((step) => step.travelMode === "TRANSIT")
      .map((step) => step.transitDetails?.transitLine?.nameShort ?? step.transitDetails?.transitLine?.name)
      .filter((name): name is string => Boolean(name));
    if (lines.length > 0) {
      const transfers = lines.length - 1;
      summary = `${lines.join(", then ")}, ${transfers === 0 ? "no transfer" : transfers === 1 ? "1 transfer" : `${transfers} transfers`}`;
    }
  }
  return {
    minutes: Math.round(seconds / 60),
    mode,
    routed: true,
    summary,
    distanceKm: Math.round(((route.distanceMeters ?? 0) / 1000) * 10) / 10,
  };
}

interface PlacesResponse {
  places?: { rating?: number; userRatingCount?: number }[];
}

export interface RatedFood {
  /** Places rated 4.5 or higher with at least 50 ratings. */
  highlyRated: number;
  /** How many places Google returned; it caps this at 20. */
  sampled: number;
}

/** How many of the most prominent restaurants within a 10-minute walk are rated 4.5 or higher. */
export async function ratedFoodNearby(lat: number, lng: number): Promise<RatedFood | null> {
  const key = serverKey();
  if (!key) return null;
  const data = await getJson<PlacesResponse>("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    body: JSON.stringify({
      includedTypes: ["restaurant"],
      maxResultCount: 20,
      rankPreference: "POPULARITY",
      locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius: 800 } },
    }),
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "places.rating,places.userRatingCount",
    },
  });
  const places = data.places ?? [];
  return {
    highlyRated: places.filter((p) => (p.rating ?? 0) >= 4.5 && (p.userRatingCount ?? 0) >= 50).length,
    sampled: places.length,
  };
}
