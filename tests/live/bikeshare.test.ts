import { expect, test } from "vitest";
import { bikeShareNear } from "@/lib/sources/bikeshare";

// A point in the middle of each city, where every system has docks.
const CENTRES = {
  nyc: [40.7484, -73.9857],
  sf: [37.7793, -122.4193],
  chicago: [41.8789, -87.6359],
  boston: [42.3505, -71.0763],
  philly: [39.9526, -75.1652],
  pittsburgh: [40.4406, -79.9959],
} as const;

test.each(Object.entries(CENTRES))("%s has a bike-share dock near its centre", async (city, [lat, lng]) => {
  const bikes = await bikeShareNear(city as keyof typeof CENTRES, lat, lng);
  console.log(city, JSON.stringify(bikes));
  expect(bikes.nearestM).not.toBeNull();
  expect(bikes.nearestM!).toBeLessThan(800);
  expect(bikes.nearestName).toBeTruthy();
});
