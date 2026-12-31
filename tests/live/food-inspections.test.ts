import { expect, test } from "vitest";
import { foodInspectionsNear } from "@/lib/sources/food-inspections";

// One busy restaurant street in each city that publishes inspection results.
const STREETS = {
  nyc: { where: "350 5th Avenue, Midtown Manhattan", lat: 40.7484, lng: -73.9857 },
  sf: { where: "Valencia Street at 18th Street, the Mission", lat: 37.7617, lng: -122.4216 },
  chicago: { where: "Belmont Avenue at Clark Street, Lakeview", lat: 41.9401, lng: -87.653 },
  boston: { where: "Newbury Street at Fairfield Street, Back Bay", lat: 42.3493, lng: -71.081 },
  pittsburgh: { where: "Penn Avenue at 21st Street, the Strip District", lat: 40.4517, lng: -79.9836 },
} as const;

test.each(Object.entries(STREETS))("%s has inspected restaurants near a busy street", async (city, street) => {
  const started = Date.now();
  const found = await foodInspectionsNear(city as keyof typeof STREETS, street.lat, street.lng);
  const firstMs = Date.now() - started;
  // The second call reuses the city-wide share, as every report after the first does.
  const again = Date.now();
  await foodInspectionsNear(city as keyof typeof STREETS, street.lat, street.lng);
  console.log(city, street.where, `first ${firstMs} ms, then ${Date.now() - again} ms`, JSON.stringify(found));

  expect(found).not.toBeNull();
  const result = found!;
  expect(result.radiusM).toBe(400);
  expect(result.inspected).toBeGreaterThan(15);
  expect(result.inspected).toBeLessThan(1500);
  expect(result.top).toBeGreaterThan(result.inspected * 0.4);
  expect(result.top + result.poor).toBeLessThanOrEqual(result.inspected);
  expect(result.poor).toBeLessThan(result.inspected * 0.25);
  expect(result.cityTopShare).not.toBeNull();
  expect(result.cityTopShare!).toBeGreaterThan(0.5);
  expect(result.cityTopShare!).toBeLessThanOrEqual(1);
  expect(result.topLabel).toBeTruthy();
  expect(result.poorLabel).toBeTruthy();
  expect(result.periodLabel).toMatch(/^[A-Z][a-z]+ (\d{4} )?to [A-Z][a-z]+ \d{4}$/);
  expect(result.source.url).toMatch(/^https:\/\//);
});

test("Philadelphia publishes no inspection results, so there is nothing to report", async () => {
  expect(await foodInspectionsNear("philly", 39.9496, -75.1718)).toBeNull();
});
