import { expect } from "vitest";
import { geocode } from "@/lib/sources/geocode";
import type { CityAdapter, CityId } from "@/lib/types";

/**
 * Runs every adapter method against one real address and checks the shape of what comes back.
 * Prints the results so a person can judge whether the numbers are believable.
 */
export async function exerciseAdapter(adapter: CityAdapter, city: CityId, address: string) {
  let geo = await geocode(city, address);
  if (adapter.enrich) geo = await adapter.enrich(geo);
  console.log("geo", JSON.stringify(geo));
  expect(geo.lat).toBeTypeOf("number");

  const [crime, noise, building, construction] = await Promise.all([
    adapter.crime(geo),
    adapter.noise(geo),
    adapter.building(geo),
    adapter.construction(geo),
  ]);
  console.log("crime", JSON.stringify(crime));
  console.log("noise", JSON.stringify(noise));
  console.log("building", JSON.stringify(building));
  console.log("construction", JSON.stringify(construction));

  if (crime) {
    expect(crime.cityTotal).toBeGreaterThan(1000);
    expect(crime.nearby).toBeGreaterThanOrEqual(0);
    expect(crime.nearby).toBeLessThan(crime.cityTotal);
    expect(crime.periodDays).toBeGreaterThan(60);
  }
  if (noise) {
    expect(noise.cityTotal).toBeGreaterThan(100);
    expect(noise.nearby).toBeLessThan(noise.cityTotal);
  }
  if (construction) {
    for (const project of construction.projects) {
      expect(project.distanceM).toBeLessThanOrEqual(construction.radiusM);
    }
  }
  return { geo, crime, noise, building, construction };
}
