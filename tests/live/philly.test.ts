import { expect, test } from "vitest";
import { philly } from "@/lib/cities/philly";
import { exerciseAdapter } from "./helpers";

test("Philadelphia adapter returns believable data for a large Center City apartment building", async () => {
  // The Sterling, a 1961 rental tower the city files as 1801-45 John F Kennedy Blvd.
  const result = await exerciseAdapter(philly, "philly", "1815 John F Kennedy Boulevard");
  expect(result.geo.ids.opa).toMatch(/^\d{9}$/);
  expect(result.geo.ids.address).toBe("1801-45 JOHN F KENNEDY BLVD");
  expect(result.geo.ids.match).toBeUndefined();
  expect(result.building?.yearBuilt).toBeGreaterThan(1800);
  expect(result.building?.floors).toBeGreaterThan(10);
  expect(result.building?.units).toBeGreaterThan(100);
  expect(result.building?.owner).toBeTruthy();
  expect(result.building?.openIssues).not.toBeNull();
  expect(result.crime?.nearby).toBeGreaterThan(0);
  expect(result.crime?.nearbyPrevious).toBeGreaterThan(0);
  expect(result.crime?.categories.length).toBeGreaterThan(0);
  // Philadelphia publishes no noise complaints.
  expect(result.noise).toBeNull();
});

test("Philadelphia adapter finds new buildings near Rittenhouse Square", async () => {
  const result = await exerciseAdapter(philly, "philly", "2116 Chestnut Street");
  expect(result.geo.ids.opa).toMatch(/^\d{9}$/);
  expect(result.geo.ids.address).toBe("2116 CHESTNUT ST");
  expect(result.building?.units).toBeGreaterThan(100);
  expect(result.construction?.projects.length).toBeGreaterThan(0);
  expect(result.construction?.projects.some((project) => project.label.startsWith("New "))).toBe(true);
});
