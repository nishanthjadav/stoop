import { expect, test } from "vitest";
import {
  commuteMorning,
  minutesToMany,
  oneToManyUrl,
  planUrl,
  summarize,
  tripFromPlan,
  type Itinerary,
  type OneToManyResponse,
  type PlanResponse,
} from "@/lib/sources/routing";

// Real responses from api.transitous.org, saved on 30 December 2026 and cut down to the fields
// Stoop reads and to two of the trips offered.

// 30th Avenue, Astoria, to Bryant Park by transit: the N direct, or the W and a change to the 7.
const ASTORIA_TO_MIDTOWN: PlanResponse = {
  direct: [],
  itineraries: [
    {
      duration: 1800,
      transfers: 0,
      legs: [
        {
          mode: "WALK",
          duration: 180,
          distance: 180,
          from: { lat: 40.7667, lon: -73.9214 },
          to: { lat: 40.76678, lon: -73.92148 }
        },
        {
          mode: "SUBWAY",
          duration: 1200,
          from: { lat: 40.76678, lon: -73.92148 },
          to: { lat: 40.75467, lon: -73.98676 },
          routeLongName: "Broadway Local",
          displayName: "N",
          agencyName: "MTA New York City Transit",
          intermediateStops: [
            { lat: 40.76182, lon: -73.92551 },
            { lat: 40.7568, lon: -73.92957 },
            { lat: 40.75288, lon: -73.93276 },
            { lat: 40.75058, lon: -73.9402 },
            { lat: 40.76266, lon: -73.96726 },
            { lat: 40.76481, lon: -73.97335 },
            { lat: 40.76466, lon: -73.98066 },
            { lat: 40.7599, lon: -73.98414 }
          ]
        },
        {
          mode: "WALK",
          duration: 420,
          distance: 442,
          from: { lat: 40.75467, lon: -73.98676 },
          to: { lat: 40.7536, lon: -73.9832 }
        }
      ]
    },
    {
      duration: 1500,
      transfers: 1,
      legs: [
        {
          mode: "WALK",
          duration: 180,
          distance: 180,
          from: { lat: 40.7667, lon: -73.9214 },
          to: { lat: 40.76678, lon: -73.92148 }
        },
        {
          mode: "SUBWAY",
          duration: 420,
          from: { lat: 40.76678, lon: -73.92148 },
          to: { lat: 40.75058, lon: -73.9402 },
          routeLongName: "Broadway Local",
          displayName: "W",
          agencyName: "MTA New York City Transit",
          intermediateStops: [
            { lat: 40.76182, lon: -73.92551 },
            { lat: 40.7568, lon: -73.92957 },
            { lat: 40.75288, lon: -73.93276 }
          ]
        },
        {
          mode: "WALK",
          duration: 120,
          from: { lat: 40.75058, lon: -73.9402 },
          to: { lat: 40.75058, lon: -73.9402 }
        },
        {
          mode: "SUBWAY",
          duration: 660,
          from: { lat: 40.75058, lon: -73.9402 },
          to: { lat: 40.75382, lon: -73.98196 },
          routeLongName: "Flushing Local",
          displayName: "7",
          agencyName: "MTA New York City Transit",
          intermediateStops: [
            { lat: 40.74703, lon: -73.94527 },
            { lat: 40.74221, lon: -73.94891 },
            { lat: 40.74263, lon: -73.95358 },
            { lat: 40.75143, lon: -73.97604 }
          ]
        },
        {
          mode: "WALK",
          duration: 120,
          distance: 83,
          from: { lat: 40.75382, lon: -73.98196 },
          to: { lat: 40.7536, lon: -73.9832 }
        }
      ]
    }
  ]
};

// Logan Square to Willis Tower by transit: the Blue Line and a bus, or the Blue Line and a walk.
const LOGAN_SQUARE_TO_LOOP: PlanResponse = {
  direct: [],
  itineraries: [
    {
      duration: 1620,
      transfers: 1,
      legs: [
        {
          mode: "WALK",
          duration: 60,
          distance: 31,
          from: { lat: 41.9297, lon: -87.7083 },
          to: { lat: 41.92973, lon: -87.70854 }
        },
        {
          mode: "SUBWAY",
          duration: 1020,
          from: { lat: 41.92973, lon: -87.70854 },
          to: { lat: 41.8807, lon: -87.62938 },
          routeLongName: "Blue Line",
          displayName: "Blue Line",
          agencyName: "Chicago Transit Authority",
          intermediateStops: [
            { lat: 41.92194, lon: -87.69689 },
            { lat: 41.91616, lon: -87.68736 },
            { lat: 41.90974, lon: -87.67744 },
            { lat: 41.90336, lon: -87.6665 },
            { lat: 41.89608, lon: -87.65521 },
            { lat: 41.89119, lon: -87.64758 },
            { lat: 41.88574, lon: -87.63088 },
            { lat: 41.88316, lon: -87.62944 }
          ]
        },
        {
          mode: "WALK",
          duration: 240,
          from: { lat: 41.8807, lon: -87.62938 },
          to: { lat: 41.87948, lon: -87.63111 }
        },
        {
          mode: "BUS",
          duration: 120,
          from: { lat: 41.87948, lon: -87.63111 },
          to: { lat: 41.87941, lon: -87.63655 },
          routeLongName: "Stony Island",
          displayName: "28",
          agencyName: "Chicago Transit Authority",
          intermediateStops: [
            { lat: 41.87943, lon: -87.63403 }
          ]
        },
        {
          mode: "WALK",
          duration: 180,
          distance: 138,
          from: { lat: 41.87941, lon: -87.63655 },
          to: { lat: 41.8789, lon: -87.6359 }
        }
      ]
    },
    {
      duration: 1680,
      transfers: 0,
      legs: [
        {
          mode: "WALK",
          duration: 60,
          distance: 31,
          from: { lat: 41.9297, lon: -87.7083 },
          to: { lat: 41.92973, lon: -87.70854 }
        },
        {
          mode: "SUBWAY",
          duration: 960,
          from: { lat: 41.92973, lon: -87.70854 },
          to: { lat: 41.8807, lon: -87.62938 },
          routeLongName: "Blue Line",
          displayName: "Blue Line",
          agencyName: "Chicago Transit Authority",
          intermediateStops: [
            { lat: 41.92194, lon: -87.69689 },
            { lat: 41.91616, lon: -87.68736 },
            { lat: 41.90974, lon: -87.67744 },
            { lat: 41.90336, lon: -87.6665 },
            { lat: 41.89608, lon: -87.65521 },
            { lat: 41.89119, lon: -87.64758 },
            { lat: 41.88574, lon: -87.63088 },
            { lat: 41.88316, lon: -87.62944 }
          ]
        },
        {
          mode: "WALK",
          duration: 660,
          distance: 747,
          from: { lat: 41.8807, lon: -87.62938 },
          to: { lat: 41.8789, lon: -87.6359 }
        }
      ]
    }
  ]
};

// Bedford Avenue, Williamsburg, to Union Square by bike.
const WILLIAMSBURG_TO_UNION_SQUARE: PlanResponse = {
  direct: [
    {
      duration: 1452,
      transfers: 0,
      legs: [
        {
          mode: "BIKE",
          duration: 1452,
          distance: 6102,
          from: { lat: 40.717, lon: -73.9565 },
          to: { lat: 40.7359, lon: -73.9911 }
        }
      ]
    }
  ],
  itineraries: []
};

// Bryant Park to Astoria, Williamsburg, Crown Heights, the Bronx, the Staten Island Greenbelt
// (no route either way), and a spot on the next block, by transit and then by bike.
const MIDTOWN_TO_SIX_BY_TRANSIT: OneToManyResponse = {
  street_durations: [{}, {}, {}, {}, {}, { duration: 133 }],
  transit_durations: [
    [{ duration: 2040, transfers: 0 }, { duration: 1740, transfers: 1 }],
    [{ duration: 1500, transfers: 1 }],
    [{ duration: 2940, transfers: 0 }, { duration: 2520, transfers: 1 }],
    [{ duration: 3180, transfers: 0 }],
    [],
    [{ duration: 600, transfers: 0 }],
  ],
};
const MIDTOWN_TO_SIX_BY_BIKE: OneToManyResponse = [
  { duration: 1900 },
  { duration: 2014 },
  { duration: 2807 },
  { duration: 3998 },
  {},
  { duration: 205 },
];

const ASTORIA = { lat: 40.7667, lng: -73.9214 };
const BRYANT_PARK = { lat: 40.7536, lng: -73.9832 };
const WEDNESDAY = new Date("2026-12-30T15:00:00Z");

/** A one-ride trip with a short walk at each end, for checking how lines are named. */
function trip(...rides: { mode: string; displayName: string; routeLongName?: string; agencyName?: string }[]): Itinerary {
  const here = { lat: 0, lon: 0 };
  const walk = { mode: "WALK", duration: 120, distance: 100, from: here, to: here };
  return {
    duration: 1200,
    transfers: rides.length - 1,
    legs: [walk, ...rides.flatMap((ride) => [{ ...ride, duration: 600, from: here, to: here }, walk])],
  };
}

test("trips are planned for 8:30am local time on the next working day", () => {
  // Wednesday in winter: Thursday at 8:30am Eastern, Central, and Pacific standard time.
  expect(commuteMorning("nyc", WEDNESDAY).toISOString()).toBe("2026-12-31T13:30:00.000Z");
  expect(commuteMorning("chicago", WEDNESDAY).toISOString()).toBe("2026-12-31T14:30:00.000Z");
  expect(commuteMorning("sf", WEDNESDAY).toISOString()).toBe("2026-12-31T16:30:00.000Z");
  // Wednesday in summer: daylight saving time moves the clock an hour.
  expect(commuteMorning("pittsburgh", new Date("2026-07-01T12:00:00Z")).toISOString()).toBe("2026-07-02T12:30:00.000Z");
  expect(commuteMorning("sf", new Date("2026-07-01T12:00:00Z")).toISOString()).toBe("2026-07-02T15:30:00.000Z");
});

test("weekends, Mondays, and major holidays are skipped", () => {
  // Thursday, New Year's Eve: Friday is a holiday, so the next working day is Tuesday.
  expect(commuteMorning("boston", new Date("2026-12-31T15:00:00Z")).toISOString()).toBe("2027-01-05T13:30:00.000Z");
  // Friday 3 July: Saturday the 4th, Sunday, and Monday are out.
  expect(commuteMorning("philly", new Date("2026-07-03T12:00:00Z")).toISOString()).toBe("2026-07-07T12:30:00.000Z");
  // The day before Thanksgiving 2026 (Thursday 26 November).
  expect(commuteMorning("nyc", new Date("2026-11-25T15:00:00Z")).toISOString()).toBe("2026-11-27T13:30:00.000Z");
});

test("the next day is counted from the date in the city, not the date in UTC", () => {
  // 10pm on Tuesday 9 June in New York is already Wednesday in UTC.
  expect(commuteMorning("nyc", new Date("2026-06-10T02:00:00Z")).toISOString()).toBe("2026-06-10T12:30:00.000Z");
});

test("a transit request asks for the trips setting off in the half hour from 8:30am", () => {
  const url = new URL(planUrl("nyc", ASTORIA, BRYANT_PARK, "transit", WEDNESDAY));
  expect(url.origin + url.pathname).toBe("https://api.transitous.org/api/v6/plan");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    fromPlace: "40.76670,-73.92140",
    toPlace: "40.75360,-73.98320",
    time: "2026-12-31T13:30:00.000Z",
    detailedLegs: "false",
    searchWindow: "1800",
  });
});

test("a walking, cycling, or driving request switches transit off", () => {
  const modes = { walk: "WALK", bike: "BIKE", car: "CAR" } as const;
  for (const mode of ["walk", "bike", "car"] as const) {
    const params = new URL(planUrl("nyc", ASTORIA, BRYANT_PARK, mode, WEDNESDAY)).searchParams;
    expect(params.get("transitModes")).toBe("");
    expect(params.get("directModes")).toBe(modes[mode]);
    expect(params.get("maxDirectTime")).toBe("10800");
    expect(params.has("searchWindow")).toBe(false);
  }
});

test("a direct train is preferred to a transfer that saves five minutes", () => {
  expect(tripFromPlan(ASTORIA_TO_MIDTOWN, "transit")).toEqual({
    minutes: 30,
    mode: "transit",
    routed: true,
    summary: "N train, then 7 min walk",
    distanceKm: 8.2,
  });
});

test("a transfer that saves one minute is not worth making", () => {
  const result = tripFromPlan(LOGAN_SQUARE_TO_LOOP, "transit");
  expect(result?.minutes).toBe(28);
  expect(result?.summary).toBe("Blue Line, then 11 min walk");
});

test("a transfer that saves ten minutes is worth making", () => {
  const [direct, viaThe7] = ASTORIA_TO_MIDTOWN.itineraries ?? [];
  const slowDirect = { ...direct, duration: viaThe7.duration + 600 };
  const result = tripFromPlan({ itineraries: [slowDirect, viaThe7] }, "transit");
  expect(result?.minutes).toBe(25);
  expect(result?.summary).toBe("W and 7 trains, 1 transfer");
});

test("a bike trip has the routed distance and no summary", () => {
  expect(tripFromPlan(WILLIAMSBURG_TO_UNION_SQUARE, "bike")).toEqual({
    minutes: 24,
    mode: "bike",
    routed: true,
    summary: null,
    distanceKm: 6.1,
  });
});

test("no route is null", () => {
  expect(tripFromPlan({ direct: [], itineraries: [] }, "transit")).toBeNull();
  expect(tripFromPlan({}, "car")).toBeNull();
});

test("by transit, a quicker walk wins", () => {
  const here = { lat: 0, lon: 0 };
  const walk = { duration: 480, transfers: 0, legs: [{ mode: "WALK", duration: 480, distance: 600, from: here, to: here }] };
  const result = tripFromPlan({ direct: [walk], itineraries: [trip({ mode: "BUS", displayName: "M15" })] }, "transit");
  expect(result).toEqual({
    minutes: 8,
    mode: "transit",
    routed: true,
    summary: "Quicker to walk than to ride",
    distanceKm: 0.6,
  });
});

test("lines are named the way riders name them", () => {
  const bart = { mode: "SUBWAY", displayName: "Yellow-N", routeLongName: "Millbrae/SF Int'l SFO to Antioch", agencyName: "Bay Area Rapid Transit" };
  const silver = { mode: "SUBWAY", displayName: "SLVR", routeLongName: "SILVER LINE" };
  const orange = { mode: "SUBWAY", displayName: "Orange Line", routeLongName: "Orange Line" };
  const market = { mode: "SUBWAY", displayName: "L1", routeLongName: "Market-Frankford Line All Stops" };
  const bus = (name: string) => ({ mode: "BUS", displayName: name });

  expect(summarize(trip(orange))).toBe("Orange Line, no transfer");
  expect(summarize(trip(market))).toBe("L1 train, no transfer");
  expect(summarize(trip(bart, bus("14R")))).toBe("BART and 14R bus, 1 transfer");
  expect(summarize(trip(bart, { ...bart, displayName: "Red-N" }))).toBe("BART, 1 transfer");
  expect(summarize(trip(bus("64"), bus("P68")))).toBe("64 and P68 buses, 1 transfer");
  expect(summarize(trip(bus("64"), bus("52L"), silver))).toBe("64 bus, 52L bus, and Silver Line, 2 transfers");
  expect(summarize(trip(market, { ...market, displayName: "B1" }, { ...market, displayName: "T2", mode: "TRAM" }))).toBe(
    "L1, B1, and T2 trains, 2 transfers",
  );
  expect(summarize(trip({ mode: "FERRY", displayName: "ER" }))).toBe("ER ferry, no transfer");
});

test("a request for many places lists them in order", () => {
  const points = [ASTORIA, { lat: 40.717, lng: -73.9565 }];
  const transit = new URL(oneToManyUrl("nyc", BRYANT_PARK, points, "transit", WEDNESDAY));
  expect(transit.pathname).toBe("/api/experimental/one-to-many-intermodal");
  expect(Object.fromEntries(transit.searchParams)).toEqual({
    one: "40.75360;-73.98320",
    many: "40.76670;-73.92140,40.71700;-73.95650",
    arriveBy: "false",
    maxMatchingDistance: "250",
    time: "2026-12-31T13:30:00.000Z",
    maxTravelTime: "180",
  });

  const bike = new URL(oneToManyUrl("nyc", BRYANT_PARK, points, "bike", WEDNESDAY));
  expect(bike.pathname).toBe("/api/v1/one-to-many");
  expect(Object.fromEntries(bike.searchParams)).toEqual({
    one: "40.75360;-73.98320",
    many: "40.76670;-73.92140,40.71700;-73.95650",
    arriveBy: "false",
    maxMatchingDistance: "250",
    mode: "BIKE",
    max: "10800",
  });
});

test("trips to the origin are timed to arrive by 9:00am", () => {
  const params = new URL(oneToManyUrl("nyc", BRYANT_PARK, [ASTORIA], "transit", WEDNESDAY, "to")).searchParams;
  expect(params.get("arriveBy")).toBe("true");
  expect(params.get("time")).toBe("2026-12-31T14:00:00.000Z");
});

test("minutes to many places keep their order, with null where there is no route", () => {
  expect(minutesToMany(MIDTOWN_TO_SIX_BY_TRANSIT, 6)).toEqual([34, 25, 42, 53, null, 2]);
  expect(minutesToMany(MIDTOWN_TO_SIX_BY_BIKE, 6)).toEqual([32, 34, 47, 67, null, 3]);
  expect(minutesToMany([], 2)).toEqual([null, null]);
});
