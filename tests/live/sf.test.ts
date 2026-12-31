import { expect, test } from "vitest";
import { sf } from "@/lib/cities/sf";
import { exerciseAdapter } from "./helpers";

// Fox Plaza: a 1960s apartment and office tower on Market Street, with towers going up around it.
test("San Francisco adapter returns believable data for a large apartment building", async () => {
  const result = await exerciseAdapter(sf, "sf", "1390 Market St");
  expect(result.geo.ids.blocklot).toMatch(/^\d{4}[A-Z]?\d{3}[A-Z]?$/);
  expect(result.geo.neighborhood).toBeTruthy();
  expect(result.crime?.nearby).toBeGreaterThan(0);
  expect(result.crime?.nearbyPrevious).not.toBeNull();
  expect(result.noise?.nearby).toBeGreaterThan(0);
  expect(result.building?.yearBuilt).toBeGreaterThan(1800);
  expect(result.building?.units).toBeGreaterThan(100);
  expect(result.building?.openIssues).not.toBeNull();
  expect(result.building?.notes.map((note) => note.label)).toContain("Rent control");
  expect(result.construction?.projects.length).toBeGreaterThan(0);
});

// City Hall: the census geocoder spells its street differently from the city's address file.
test("San Francisco adapter matches City Hall to its parcel", async () => {
  const result = await exerciseAdapter(sf, "sf", "1 Dr Carlton B Goodlett Pl");
  expect(result.geo.ids.blocklot).toBe("0787001");
  expect(result.crime?.categories.length).toBeGreaterThan(0);
  expect(result.building?.openIssues).not.toBeNull();
  expect(result.building?.notes.map((note) => note.label)).not.toContain("Rent control");
});
