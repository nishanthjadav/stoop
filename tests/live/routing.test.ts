import { beforeEach, expect, test } from "vitest";
import { routeTrip, travelTimesFrom } from "@/lib/sources/routing";
import type { CityId, TravelMode } from "@/lib/types";

// Transitous is run by volunteers: leave more than a second between requests.
beforeEach(() => new Promise((resolve) => setTimeout(resolve, 1200)));

type Point = { lat: number; lng: number };

/** Routes one trip and prints it so a person can judge whether it is believable. */
async function trip(city: CityId, from: Point, to: Point, mode: TravelMode) {
  const started = Date.now();
  const result = await routeTrip(city, from, to, mode, new Date());
  console.log(city, mode, JSON.stringify(result), `${Date.now() - started} ms`);
  expect(result).not.toBeNull();
  expect(result?.routed).toBe(true);
  expect(result?.mode).toBe(mode);
  return result!;
}

const ASTORIA = { lat: 40.7667, lng: -73.9214 }; // 30th Avenue and 31st Street
const BRYANT_PARK = { lat: 40.7536, lng: -73.9832 }; // 42nd Street and 6th Avenue
const WILLIAMSBURG = { lat: 40.717, lng: -73.9565 }; // Bedford Avenue and North 7th Street
const UNION_SQUARE = { lat: 40.7359, lng: -73.9911 };
const LOGAN_SQUARE = { lat: 41.9297, lng: -87.7083 }; // Milwaukee Avenue and Kedzie Avenue
const WILLIS_TOWER = { lat: 41.8789, lng: -87.6359 }; // 233 South Wacker Drive

test("New York: Astoria to Midtown by subway", async () => {
  const result = await trip("nyc", ASTORIA, BRYANT_PARK, "transit");
  expect(result.minutes).toBeGreaterThanOrEqual(22);
  expect(result.minutes).toBeLessThanOrEqual(38);
  expect(result.summary).toMatch(/\b(N|W|7|R|M)\b.*train/);
  expect(result.distanceKm).toBeGreaterThan(5);
  expect(result.distanceKm).toBeLessThan(11);
});

test("San Francisco: the Mission to Salesforce Tower by BART", async () => {
  // 24th Street and Mission Street to 415 Mission Street.
  const result = await trip("sf", { lat: 37.7522, lng: -122.4184 }, { lat: 37.7897, lng: -122.3972 }, "transit");
  expect(result.minutes).toBeGreaterThanOrEqual(12);
  expect(result.minutes).toBeLessThanOrEqual(28);
  expect(result.summary).toMatch(/BART/);
});

test("Boston: Jamaica Plain to Downtown Crossing on the Orange Line", async () => {
  // Beside Green Street station to Washington Street and Summer Street.
  const result = await trip("boston", { lat: 42.3105, lng: -71.1075 }, { lat: 42.3555, lng: -71.0605 }, "transit");
  expect(result.minutes).toBeGreaterThanOrEqual(15);
  expect(result.minutes).toBeLessThanOrEqual(30);
  expect(result.summary).toMatch(/Orange Line/);
});

test("Chicago: Logan Square to Willis Tower on the Blue Line", async () => {
  const result = await trip("chicago", LOGAN_SQUARE, WILLIS_TOWER, "transit");
  expect(result.minutes).toBeGreaterThanOrEqual(22);
  expect(result.minutes).toBeLessThanOrEqual(40);
  expect(result.summary).toMatch(/Blue Line/);
});

test("Philadelphia: Fishtown to City Hall on the Market-Frankford Line", async () => {
  // Girard Avenue and Frankford Avenue to Broad Street and Market Street.
  const result = await trip("philly", { lat: 39.9686, lng: -75.1345 }, { lat: 39.9526, lng: -75.1652 }, "transit");
  expect(result.minutes).toBeGreaterThanOrEqual(10);
  expect(result.minutes).toBeLessThanOrEqual(25);
  expect(result.summary).toMatch(/^L\d? train/);
});

test("Pittsburgh: Squirrel Hill to Downtown by bus", async () => {
  // Forbes Avenue and Murray Avenue to the US Steel Tower, 600 Grant Street.
  const result = await trip("pittsburgh", { lat: 40.4384, lng: -79.9229 }, { lat: 40.4416, lng: -79.995 }, "transit");
  expect(result.minutes).toBeGreaterThanOrEqual(20);
  expect(result.minutes).toBeLessThanOrEqual(45);
  expect(result.summary).toMatch(/bus/);
});

test("New York: Williamsburg to Union Square by bike", async () => {
  const result = await trip("nyc", WILLIAMSBURG, UNION_SQUARE, "bike");
  expect(result.minutes).toBeGreaterThanOrEqual(18);
  expect(result.minutes).toBeLessThanOrEqual(35);
  expect(result.distanceKm).toBeGreaterThan(5);
  expect(result.distanceKm).toBeLessThan(8);
  expect(result.summary).toBeNull();
});

test("Boston: Copley Square to Downtown Crossing on foot", async () => {
  const result = await trip("boston", { lat: 42.3499, lng: -71.0774 }, { lat: 42.3555, lng: -71.0605 }, "walk");
  expect(result.minutes).toBeGreaterThanOrEqual(15);
  expect(result.minutes).toBeLessThanOrEqual(30);
  expect(result.distanceKm).toBeGreaterThan(1.3);
  expect(result.distanceKm).toBeLessThan(2.2);
});

test("Chicago: Logan Square to Willis Tower by car", async () => {
  // The service ignores traffic, so this is the empty-road time: about 10 minutes, where a
  // rush-hour drive takes 20 to 35.
  const result = await trip("chicago", LOGAN_SQUARE, WILLIS_TOWER, "car");
  expect(result.minutes).toBeGreaterThanOrEqual(8);
  expect(result.minutes).toBeLessThanOrEqual(40);
  expect(result.distanceKm).toBeGreaterThan(8);
  expect(result.distanceKm).toBeLessThan(14);
});

test("New York: minutes from several homes to one Midtown office, in one request for each way of travelling", async () => {
  // Astoria, Williamsburg, Crown Heights, and the Staten Island Greenbelt, which is a bus and
  // the ferry away by transit and more than three hours away by bike (through New Jersey).
  const homes = [ASTORIA, WILLIAMSBURG, { lat: 40.6782, lng: -73.9442 }, { lat: 40.5795, lng: -74.1502 }];
  const transit = await travelTimesFrom("nyc", BRYANT_PARK, homes, "transit", new Date(), "to");
  console.log("to Bryant Park by transit", JSON.stringify(transit));
  expect(transit).toHaveLength(4);
  expect(transit[0]).toBeGreaterThanOrEqual(22);
  expect(transit[0]).toBeLessThanOrEqual(42);
  expect(transit[1]).toBeGreaterThanOrEqual(18);
  expect(transit[1]).toBeLessThanOrEqual(40);
  expect(transit[2]).toBeGreaterThanOrEqual(30);
  expect(transit[2]).toBeLessThanOrEqual(60);
  expect(transit[3]).toBeGreaterThanOrEqual(75);
  expect(transit[3]).toBeLessThanOrEqual(130);

  await new Promise((resolve) => setTimeout(resolve, 1200));
  const bike = await travelTimesFrom("nyc", BRYANT_PARK, homes, "bike", new Date());
  console.log("from Bryant Park by bike", JSON.stringify(bike));
  expect(bike[0]).toBeGreaterThanOrEqual(22);
  expect(bike[0]).toBeLessThanOrEqual(45);
  expect(bike[3]).toBeNull();
});
