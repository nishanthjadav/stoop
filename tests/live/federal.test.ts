import { describe, expect, test } from "vitest";
import { floodZone } from "@/lib/sources/flood";
import { transportNoise, type NoiseBand } from "@/lib/sources/noise-map";
import { walkability } from "@/lib/sources/walkability";

// One address per city, with the point the Census geocoder gives for it.
const ADDRESSES = [
  { city: "New York", address: "350 5th Ave", lat: 40.74785, lng: -73.98508 },
  { city: "San Francisco", address: "1390 Market St", lat: 37.77675, lng: -122.41751 },
  { city: "Boston", address: "75 Saint Alphonsus Street", lat: 42.3335, lng: -71.10109 },
  { city: "Chicago", address: "555 W Madison St", lat: 41.88179, lng: -87.64199 },
  { city: "Philadelphia", address: "2116 Chestnut Street", lat: 39.95234, lng: -75.17631 },
  { city: "Pittsburgh", address: "320 Fort Duquesne Blvd", lat: 40.4427, lng: -80.00729 },
];

/** Runs one lookup, and prints what came back and how long it took so a person can judge it. */
async function timed<T>(label: string, lookup: () => Promise<T>): Promise<T> {
  const started = performance.now();
  const result = await lookup();
  console.log(`${label} (${Math.round(performance.now() - started)} ms)`, JSON.stringify(result));
  return result;
}

function expectBelievableBand(band: NoiseBand | null) {
  if (!band) return;
  expect([45, 50, 55, 60, 70, 80, 90]).toContain(band.minDb);
  if (band.maxDb !== null) expect(band.maxDb).toBeGreaterThan(band.minDb);
}

describe.each(ADDRESSES)("$city: $address", ({ city, lat, lng }) => {
  test("transportation noise", async () => {
    const noise = await timed(`${city} noise`, () => transportNoise(lat, lng));
    expect(noise).not.toBeNull();
    expect(noise?.year).toBe(2022);
    expect(noise?.floorDb).toBe(45);
    // Every one of these addresses is on a busy city-centre street or beside a main road.
    expect(noise?.combined).not.toBeNull();
    const parts = [noise?.road, noise?.aviation, noise?.rail];
    for (const band of [noise?.combined, ...parts]) expectBelievableBand(band ?? null);
    // The combined level adds the three sources, so it cannot sit in a quieter band than any of them.
    for (const band of parts) {
      if (band) expect(noise?.combined?.minDb).toBeGreaterThanOrEqual(band.minDb);
    }
  });

  test("flood zone", async () => {
    const flood = await timed(`${city} flood`, () => floodZone(lat, lng));
    // FEMA has a digital flood map for all six cities.
    expect(flood).not.toBeNull();
    expect(["high", "moderate", "minimal", "undetermined"]).toContain(flood?.risk);
    expect(flood?.zone).toMatch(/^[A-Z]/);
    expect(flood?.summary.length).toBeGreaterThan(20);
  });

  test("walkability", async () => {
    const walk = await timed(`${city} walkability`, () => walkability(lat, lng));
    expect(walk).not.toBeNull();
    if (!walk) return;
    // All six addresses are in dense city neighbourhoods.
    expect(walk.index).toBeGreaterThan(10.5);
    expect(walk.index).toBeLessThanOrEqual(20);
    expect(["Above average walkable", "Most walkable"]).toContain(walk.label);
    expect(walk.blockGroup).toMatch(/^\d{12}$/);
    const { intersectionDensity, transitProximity, employmentMix, employmentHouseholdMix } = walk.components;
    for (const rank of [intersectionDensity, transitProximity, employmentMix, employmentHouseholdMix]) {
      expect(rank).toBeGreaterThanOrEqual(1);
      expect(rank).toBeLessThanOrEqual(20);
    }
    // EPA's formula: a third each for intersections and transit, a sixth each for the two mixes.
    const expected = (intersectionDensity + transitProximity) / 3 + (employmentMix + employmentHouseholdMix) / 6;
    expect(walk.index).toBeCloseTo(expected, 1);
    expect(walk.transitStopM).not.toBeNull();
  });
});

describe("places with a known answer", () => {
  test("a runway at San Francisco International is loud, and the noise is from aircraft", async () => {
    const noise = await timed("SFO runway noise", () => transportNoise(37.6213, -122.379));
    expect(noise?.aviation?.minDb).toBeGreaterThanOrEqual(65);
    expect(noise?.combined?.minDb).toBeGreaterThanOrEqual(65);
  });

  test("a point in the desert is below the map's floor, which is not the same as no answer", async () => {
    const noise = await timed("Nevada desert noise", () => transportNoise(39.5, -116.9));
    expect(noise).not.toBeNull();
    expect(noise?.combined).toBeNull();
  });

  test("Honolulu is outside the lower 48 states' noise map", async () => {
    expect(await transportNoise(21.3069, -157.8583)).toBeNull();
  });

  test("the Red Hook waterfront in Brooklyn is in the 1%-annual-chance floodplain", async () => {
    const flood = await timed("Red Hook flood", () => floodZone(40.6745, -74.0115));
    expect(flood?.risk).toBe("high");
    expect(flood?.zone).toBe("AE");
  });

  test("the open Atlantic has no flood map and no block group", async () => {
    expect(await floodZone(38, -70)).toBeNull();
    expect(await walkability(38, -70)).toBeNull();
  });
});
