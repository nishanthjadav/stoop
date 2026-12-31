// Door-to-door travel time from an address to the user's office. In order of preference:
//   1. Google Routes, when GOOGLE_MAPS_SERVER_KEY is set.
//   2. Transitous (free, no key), when ROUTING_CONTACT is set: real timetables for transit,
//      and real routes for walking and cycling. Its terms ask every project to say how to
//      reach it, so it stays off until that is filled in. Its driving times ignore traffic,
//      so driving keeps the estimate.
//   3. An estimate from straight-line distance.

import { routeCommute } from "./sources/google";
import { routeTrip } from "./sources/routing";
import type { CityId, CommuteResult, TravelMode } from "./types";
import { distanceM } from "./util";

/** Credit for Transitous, which asks for a link to its list of timetable sources. */
export const TRANSITOUS = { name: "Transitous", url: "https://transitous.org/sources/" };

/** Whether real routes from Transitous may be asked for (see the note at the top of this file). */
export function freeRoutingEnabled(): boolean {
  return Boolean(process.env.ROUTING_CONTACT);
}

/**
 * Rough door-to-door minutes for a straight-line distance. Streets add about 30% to the
 * distance. Transit includes a fixed 12 minutes for walking to the stop and waiting.
 */
export function estimateMinutes(km: number, mode: TravelMode): number {
  const streetKm = km * 1.3;
  switch (mode) {
    case "walk":
      return Math.round(streetKm * 12.5);
    case "bike":
      return Math.round(3 + streetKm * 4.2);
    case "car":
      return Math.round(6 + streetKm * 2.6);
    case "transit":
      return Math.round(12 + streetKm * 2.6);
  }
}

/** The quickest of several ways to travel a straight-line distance, and which one it is. */
export function fastestEstimate(km: number, modes: TravelMode[]): { minutes: number; mode: TravelMode } {
  return modes
    .map((mode) => ({ minutes: estimateMinutes(km, mode), mode }))
    .reduce((best, next) => (next.minutes < best.minutes ? next : best));
}

/**
 * The straight-line distance someone could cover in `minutes`, the inverse of
 * `estimateMinutes`. Given several ways to travel, it is the furthest any of them reaches.
 */
export function reachKm(minutes: number, modes: TravelMode | TravelMode[]): number {
  return Math.max(
    ...[modes].flat().map((mode) => {
      const perKm = { walk: 12.5, bike: 4.2, car: 2.6, transit: 2.6 }[mode];
      const fixed = { walk: 0, bike: 3, car: 6, transit: 12 }[mode];
      return Math.max(0.3, (minutes - fixed) / perKm / 1.3);
    }),
  );
}

/** The commute by the fastest of the ways the person travels. */
export async function commute(
  city: CityId,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  modes: TravelMode[],
): Promise<CommuteResult> {
  const trips = await Promise.all(modes.map((mode) => commuteBy(city, from, to, mode)));
  return trips.reduce((best, next) => (next.minutes < best.minutes ? next : best));
}

async function commuteBy(
  city: CityId,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: TravelMode,
): Promise<CommuteResult> {
  const km = distanceM(from.lat, from.lng, to.lat, to.lng) / 1000;
  try {
    const routed = await routeCommute(city, from, to, mode);
    if (routed) return { ...routed, source: { name: "Google Routes" } };
  } catch {
    // Fall through to the next way of working it out if the routing service fails.
  }
  if (freeRoutingEnabled() && mode !== "car") {
    try {
      const routed = await routeTrip(city, from, to, mode, new Date());
      if (routed) return { ...routed, source: TRANSITOUS };
    } catch {
      // Fall through to the estimate.
    }
  }
  return {
    minutes: estimateMinutes(km, mode),
    mode,
    routed: false,
    summary: null,
    distanceKm: Math.round(km * 10) / 10,
  };
}
