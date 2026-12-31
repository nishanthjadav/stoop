// Estimates how many hours of direct sun a window gets on the shortest and longest days.
//
// The sun's position comes from the `suncalc` library. A moment counts as "sun on the
// window" when the sun is above the horizon, in front of the window (within 80 degrees of
// the direction it faces), and not hidden behind a neighbouring building. Neighbours are
// OpenStreetMap outlines with their recorded heights; a building blocks the sun when its
// roof rises above the line from the window to the sun.
//
// Limits worth knowing: only buildings within about 220 m are considered, heights are
// missing for some buildings (assumed three stories), and trees, balconies and the shape
// of the window itself are ignored.

import { getPosition, getTimes } from "suncalc";
import type { NeighbourBuilding } from "./sources/overpass";
import type { Facing, SunHours } from "./types";

export const FACING_DEGREES: Record<Facing, number> = {
  N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315,
};

export const FACING_LABEL: Record<Facing, string> = {
  N: "north", NE: "north-east", E: "east", SE: "south-east",
  S: "south", SW: "south-west", W: "west", NW: "north-west",
};

const STOREY_M = 3.2;
const STEP_MINUTES = 5;
const MIN_ALTITUDE_DEG = 2;
const MAX_OFF_AXIS_DEG = 80;

function contains(outline: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [xi, yi] = outline[i];
    const [xj, yj] = outline[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function nearestEdgeDistance(outline: [number, number][]): number {
  let best = Infinity;
  for (let i = 0; i < outline.length - 1; i++) {
    const [ax, ay] = outline[i];
    const [bx, by] = outline[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** Distance along a ray from the origin to the nearest edge of an outline it crosses, or null. */
function rayHit(outline: [number, number][], dirX: number, dirY: number): number | null {
  let nearest: number | null = null;
  for (let i = 0; i < outline.length - 1; i++) {
    const [ax, ay] = outline[i];
    const ex = outline[i + 1][0] - ax;
    const ey = outline[i + 1][1] - ay;
    const denominator = dirX * ey - dirY * ex;
    if (Math.abs(denominator) < 1e-9) continue;
    const t = (ax * ey - ay * ex) / denominator; // distance along the ray
    const u = (ax * dirY - ay * dirX) / denominator; // position along the edge
    if (t > 1 && u >= 0 && u <= 1 && (nearest === null || t < nearest)) nearest = t;
  }
  return nearest;
}

function clockTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone })
    .format(date)
    .replace(" ", "")
    .toLowerCase();
}

interface DayResult {
  hours: number;
  first: Date | null;
  last: Date | null;
}

function sunOnDay(
  day: Date,
  lat: number,
  lng: number,
  facingDeg: number,
  windowHeightM: number,
  blockers: NeighbourBuilding[],
): DayResult {
  const { sunrise, sunset } = getTimes(day, lat, lng);
  // suncalc returns null for both during polar day or night; none of Stoop's cities are that far north.
  if (!sunrise || !sunset) return { hours: 0, first: null, last: null };
  let litMinutes = 0;
  let first: Date | null = null;
  let last: Date | null = null;
  for (let time = sunrise.getTime(); time <= sunset.getTime(); time += STEP_MINUTES * 60_000) {
    const moment = new Date(time);
    const { azimuth, altitude } = getPosition(moment, lat, lng);
    if (altitude < MIN_ALTITUDE_DEG) continue;
    const offAxis = Math.abs(((azimuth - facingDeg + 540) % 360) - 180);
    if (offAxis > MAX_OFF_AXIS_DEG) continue;
    const azimuthRad = (azimuth * Math.PI) / 180;
    const dirX = Math.sin(azimuthRad);
    const dirY = Math.cos(azimuthRad);
    const slope = Math.tan((altitude * Math.PI) / 180);
    const blocked = blockers.some((building) => {
      const hit = rayHit(building.outline, dirX, dirY);
      return hit !== null && building.heightM - windowHeightM > hit * slope;
    });
    if (blocked) continue;
    litMinutes += STEP_MINUTES;
    first ??= moment;
    last = moment;
  }
  return { hours: Math.round((litMinutes / 60) * 2) / 2, first, last };
}

export function sunHours(input: {
  lat: number;
  lng: number;
  floor: number;
  facing: Facing;
  buildings: NeighbourBuilding[];
  timeZone: string;
  year: number;
}): SunHours {
  const { lat, lng, floor, facing, buildings, timeZone, year } = input;
  const windowHeightM = (Math.max(1, floor) - 0.5) * STOREY_M;
  // The address sits inside (or right beside) its own building, which cannot shade its own window.
  const blockers = buildings.filter(
    (b) => b.heightM > windowHeightM && !contains(b.outline, 0, 0) && nearestEdgeDistance(b.outline) > 4,
  );
  const facingDeg = FACING_DEGREES[facing];
  const december = sunOnDay(new Date(Date.UTC(year, 11, 21, 18)), lat, lng, facingDeg, windowHeightM, blockers);
  const june = sunOnDay(new Date(Date.UTC(year, 5, 21, 18)), lat, lng, facingDeg, windowHeightM, blockers);
  return {
    december: december.hours,
    june: june.hours,
    decemberWindow:
      december.first && december.last
        ? `${clockTime(december.first, timeZone)} to ${clockTime(december.last, timeZone)}`
        : null,
  };
}
