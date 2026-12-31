// Door-to-door travel times from Transitous (https://transitous.org), a community-run routing
// service built on MOTIS. It needs no key, plans public transit from the operators' published
// timetables in all six cities, and routes walking, cycling, and driving on OpenStreetMap.
//
// Its conditions (https://transitous.org/api/), which Stoop has to meet before going public:
//   - It is for open-source, non-commercial projects that are light on its servers. Its
//     operators ask to be contacted before a project sends more than roughly 720 routing
//     requests in 24 hours, so callers must cache what these functions return.
//   - Every request must say how to reach the project in its User-Agent. Set ROUTING_CONTACT
//     to do that.
//   - The site must link to https://transitous.org/sources/ and credit OpenStreetMap.
//
// Its limits:
//   - Car times ignore traffic and waits at junctions, so a rush-hour drive comes out far
//     too short (often about half the real time).
//   - Transit times follow the timetable, not live delays. Some operators publish timetables
//     only days ahead, and a trip planned beyond that finds no service, so trips are planned
//     for the next working day, not a week out.
//   - The call for transit times to many places at once is marked experimental by MOTIS and
//     may change without notice.
//
// Environment:
//   ROUTING_CONTACT  Optional. A website address or email address for whoever runs this copy
//                    of Stoop, added to the User-Agent of every request, as Transitous asks.

import { CITIES } from "../cities/meta";
import type { CityId, CommuteResult, TravelMode } from "../types";
import { distanceM } from "../util";
import { getJson } from "./http";

const API = "https://api.transitous.org/api";

/** Transit trips are picked from those that set off in the half hour from 8:30am. */
const WINDOW_S = 1800;

/** Trips longer than three hours are not looked for. */
const MAX_TRIP_S = 10_800;

/** How many places Transitous accepts in one one-to-many request (its `maxOneToManySize`). */
const MAX_MANY = 128;

/** How far a place may be from the nearest street and still be routed, in metres. */
const MAX_MATCH_M = 250;

/** The time a transfer has to save before a commuter would bother with it, in seconds. */
const TRANSFER_PENALTY_S = 300;

const STREET_MODE: Record<Exclude<TravelMode, "transit">, string> = {
  bike: "BIKE",
  walk: "WALK",
  car: "CAR",
};

type Point = { lat: number; lng: number };

interface Stop {
  lat: number;
  lon: number;
}

interface Leg {
  /** `WALK`, `BIKE`, or `CAR` on the street; otherwise the kind of service, such as `SUBWAY` or `BUS`. */
  mode: string;
  /** Seconds. */
  duration: number;
  /** Metres. Given for legs on the street only. */
  distance?: number;
  from: Stop;
  to: Stop;
  intermediateStops?: Stop[];
  routeLongName?: string;
  /** The route's short name, or its long name when it has no short one. */
  displayName?: string;
  agencyName?: string;
}

export interface Itinerary {
  /** Seconds, door to door. */
  duration: number;
  transfers: number;
  legs: Leg[];
}

/** The parts of a MOTIS `plan` response that Stoop reads. */
export interface PlanResponse {
  /** Trips made entirely on the street, without transit. */
  direct?: Itinerary[];
  itineraries?: Itinerary[];
}

interface Duration {
  /** Seconds. Missing when no route was found. */
  duration?: number;
}

/**
 * What the two MOTIS one-to-many calls return: a plain list for trips on the street, and for
 * transit the walking times alongside each place's best transit times by number of transfers.
 */
export type OneToManyResponse =
  | Duration[]
  | { street_durations?: Duration[]; transit_durations?: { duration: number; transfers: number }[][] };

/** How far a time zone's clocks are ahead of UTC at an instant, in milliseconds. */
function zoneOffsetMs(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallClock = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return wallClock - Math.floor(at.getTime() / 1000) * 1000;
}

/** New Year's Day, Independence Day, Thanksgiving, and Christmas, when transit runs a Sunday timetable. */
function isHoliday(day: Date): boolean {
  const month = day.getUTCMonth() + 1;
  const date = day.getUTCDate();
  if ((month === 1 && date === 1) || (month === 7 && date === 4) || (month === 12 && date === 25)) return true;
  return month === 11 && day.getUTCDay() === 4 && date >= 22 && date <= 28;
}

/**
 * 8:30am local time on the next ordinary working day after `now`: the next Tuesday to Friday
 * that is not a major holiday. Mondays are left out because most public holidays fall on one.
 */
export function commuteMorning(city: CityId, now: Date): Date {
  const { timeZone } = CITIES[city];
  // The calendar date in the city, held as midnight UTC so that counting days ignores clock changes.
  const day = new Date(now.getTime() + zoneOffsetMs(timeZone, now));
  day.setUTCHours(0, 0, 0, 0);
  do {
    day.setUTCDate(day.getUTCDate() + 1);
  } while (day.getUTCDay() < 2 || day.getUTCDay() > 5 || isHoliday(day));
  const morning = day.getTime() + 8.5 * 3_600_000;
  return new Date(morning - zoneOffsetMs(timeZone, new Date(morning)));
}

/** Coordinates to the nearest metre or so, which keeps a request for many places short. */
function place(point: Point, separator: string): string {
  return `${point.lat.toFixed(5)}${separator}${point.lng.toFixed(5)}`;
}

/** The `plan` request for one trip on the morning of the next working day. */
export function planUrl(city: CityId, from: Point, to: Point, mode: TravelMode, now: Date): string {
  const query = new URLSearchParams({
    fromPlace: place(from, ","),
    toPlace: place(to, ","),
    time: commuteMorning(city, now).toISOString(),
    // Leave out the route's shape and turn-by-turn steps.
    detailedLegs: "false",
  });
  if (mode === "transit") {
    // Walking the whole way is offered too when it takes under half an hour (the default).
    query.set("searchWindow", String(WINDOW_S));
  } else {
    query.set("transitModes", "");
    query.set("directModes", STREET_MODE[mode]);
    query.set("maxDirectTime", String(MAX_TRIP_S));
  }
  return `${API}/v6/plan?${query}`;
}

/**
 * Orders trips the way a commuter would choose: by duration, counting each transfer as five
 * extra minutes, and by fewer transfers when that ties.
 */
function byPreference(a: { duration: number; transfers: number }, b: { duration: number; transfers: number }): number {
  const cost = (trip: { duration: number; transfers: number }) => trip.duration + trip.transfers * TRANSFER_PENALTY_S;
  return cost(a) - cost(b) || a.transfers - b.transfers;
}

/**
 * The length of a leg in metres. The service measures legs on the street. A ride is measured
 * in straight lines from stop to stop, which comes out a little short.
 */
function legMetres(leg: Leg): number {
  if (leg.distance !== undefined) return leg.distance;
  const stops = [leg.from, ...(leg.intermediateStops ?? []), leg.to];
  return stops
    .slice(1)
    .reduce((sum, stop, i) => sum + distanceM(stops[i].lat, stops[i].lon, stop.lat, stop.lon), 0);
}

const PLURAL = { train: "trains", bus: "buses", ferry: "ferries", "cable car": "cable cars" } as const;

type Vehicle = keyof typeof PLURAL;

/** What riders call the vehicle on a kind of service, or null when no everyday word fits. */
function vehicle(mode: string): Vehicle | null {
  if (mode === "BUS" || mode === "COACH") return "bus";
  if (mode === "FERRY") return "ferry";
  if (mode === "CABLE_CAR") return "cable car";
  return /RAIL|SUBWAY|TRAM|SUBURBAN|LONG_DISTANCE|METRO/.test(mode) ? "train" : null;
}

/** "SILVER LINE" as "Silver Line". Names that are not all capitals are left alone. */
function titleCase(name: string): string {
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

/** The name riders use for the line a leg travels on, and its vehicle when the name needs one. */
function ride(leg: Leg): { name: string; vehicle: Vehicle | null } {
  // BART's routes are named by colour and direction ("Yellow-N"), which nobody says.
  if (leg.agencyName === "Bay Area Rapid Transit") return { name: "BART", vehicle: null };
  const long = leg.routeLongName?.trim() ?? "";
  // "Orange Line" or "Green Line B" reads better than no short name or a cryptic one ("SLVR").
  if (/\bline\b/i.test(long) && long.split(/\s+/).length <= 3) return { name: titleCase(long), vehicle: null };
  return { name: leg.displayName?.trim() || titleCase(long) || "transit", vehicle: vehicle(leg.mode) };
}

/** "N", "N and R", or "N, R, and 7". */
function list(items: string[]): string {
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/**
 * A short description of a transit trip from its legs, such as "Q train, then 5 min walk",
 * "N and R trains, 1 transfer", or "Blue Line and 28 bus, 1 transfer".
 */
export function summarize(itinerary: Itinerary): string {
  const rides = itinerary.legs
    .filter((leg) => leg.mode !== "WALK")
    .map(ride)
    .filter((next, i, all) => i === 0 || next.name !== all[i - 1].name);
  if (rides.length === 0) return "Quicker to walk than to ride";

  const shared = rides.every((r) => r.vehicle === rides[0].vehicle) ? rides[0].vehicle : null;
  const lines = shared
    ? `${list(rides.map((r) => r.name))} ${rides.length > 1 ? PLURAL[shared] : shared}`
    : list(rides.map((r) => (r.vehicle ? `${r.name} ${r.vehicle}` : r.name)));

  const { transfers } = itinerary;
  if (transfers > 0) return `${lines}, ${transfers} ${transfers === 1 ? "transfer" : "transfers"}`;
  const last = itinerary.legs[itinerary.legs.length - 1];
  const walkMinutes = last.mode === "WALK" ? Math.round(last.duration / 60) : 0;
  return `${lines}, ${walkMinutes >= 5 ? `then ${walkMinutes} min walk` : "no transfer"}`;
}

/**
 * Turns a `plan` response into the trip a commuter would take. By transit, that is the
 * preferred of the trips setting off in the half hour, or the walk when that is quicker.
 * Null when the service found no route.
 */
export function tripFromPlan(plan: PlanResponse, mode: TravelMode): CommuteResult | null {
  const [best] = [...(plan.direct ?? []), ...(plan.itineraries ?? [])].sort(byPreference);
  if (!best) return null;
  const metres = best.legs.reduce((sum, leg) => sum + legMetres(leg), 0);
  return {
    minutes: Math.round(best.duration / 60),
    mode,
    routed: true,
    summary: mode === "transit" ? summarize(best) : null,
    distanceKm: Math.round(metres / 100) / 10,
  };
}

/** Tells Transitous how to reach whoever runs this copy of Stoop, when that is configured. */
function identity(): Record<string, string> {
  const contact = process.env.ROUTING_CONTACT;
  return contact ? { "User-Agent": `stoop/0.1 (address report; ${contact})` } : {};
}

/**
 * A typical weekday-morning trip: setting off between 8:30am and 9:00am local time on the next
 * working day by transit, and at 8:30am otherwise. Returns null when the service finds no
 * route, and throws when the request fails.
 */
export async function routeTrip(
  city: CityId,
  from: Point,
  to: Point,
  mode: TravelMode,
  now: Date,
): Promise<CommuteResult | null> {
  const plan = await getJson<PlanResponse>(planUrl(city, from, to, mode, now), { headers: identity() });
  return tripFromPlan(plan, mode);
}

/**
 * The one-to-many request for up to 128 places. `direction` is "from" for trips that leave
 * `origin` at 8:30am, and "to" for trips from each place that reach `origin` by 9:00am.
 */
export function oneToManyUrl(
  city: CityId,
  origin: Point,
  points: Point[],
  mode: TravelMode,
  now: Date,
  direction: "from" | "to" = "from",
): string {
  const inbound = direction === "to";
  const query = new URLSearchParams({
    one: place(origin, ";"),
    many: points.map((point) => place(point, ";")).join(","),
    arriveBy: String(inbound),
    maxMatchingDistance: String(MAX_MATCH_M),
  });
  if (mode === "transit") {
    const morning = commuteMorning(city, now).getTime();
    query.set("time", new Date(morning + (inbound ? WINDOW_S * 1000 : 0)).toISOString());
    query.set("maxTravelTime", String(MAX_TRIP_S / 60));
    return `${API}/experimental/one-to-many-intermodal?${query}`;
  }
  query.set("mode", STREET_MODE[mode]);
  query.set("max", String(MAX_TRIP_S));
  return `${API}/v1/one-to-many?${query}`;
}

/**
 * Minutes to each of `count` places from a one-to-many response, in the order they were asked
 * for, with null where no route was found. By transit it is the preferred of the transit trips
 * and the walk.
 */
export function minutesToMany(data: OneToManyResponse, count: number): (number | null)[] {
  const street = Array.isArray(data) ? data : (data.street_durations ?? []);
  const transit = Array.isArray(data) ? [] : (data.transit_durations ?? []);
  return Array.from({ length: count }, (_, i) => {
    const walk = street[i]?.duration;
    const trips = [...(walk === undefined ? [] : [{ duration: walk, transfers: 0 }]), ...(transit[i] ?? [])];
    const [best] = trips.sort(byPreference);
    return best ? Math.round(best.duration / 60) : null;
  });
}

/**
 * Minutes from `origin` to each of `points` on a typical weekday morning, with null where the
 * service finds no route within three hours. Pass "to" as `direction` for the reverse trips,
 * from each point to `origin`, which is what ranking homes by the commute to one office needs.
 * It makes one request for every 128 points, one after another, so 200 points take two. By
 * transit, waiting for the first departure counts as travel time, so these can run a few
 * minutes longer than `routeTrip`. Throws when a request fails.
 */
export async function travelTimesFrom(
  city: CityId,
  origin: Point,
  points: Point[],
  mode: TravelMode,
  now: Date,
  direction: "from" | "to" = "from",
): Promise<(number | null)[]> {
  const minutes: (number | null)[] = [];
  for (let start = 0; start < points.length; start += MAX_MANY) {
    const batch = points.slice(start, start + MAX_MANY);
    const data = await getJson<OneToManyResponse>(oneToManyUrl(city, origin, batch, mode, now, direction), {
      headers: identity(),
      timeoutMs: 30_000,
    });
    minutes.push(...minutesToMany(data, batch.length));
  }
  return minutes;
}
