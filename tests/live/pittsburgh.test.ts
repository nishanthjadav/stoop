import { expect, test } from "vitest";
import { pittsburgh } from "@/lib/cities/pittsburgh";
import { exerciseAdapter } from "./helpers";

test("Pittsburgh adapter returns believable data for a large Downtown apartment tower", async () => {
  // Gateway Towers: a 1964 tower of about 300 condominium apartments.
  const result = await exerciseAdapter(pittsburgh, "pittsburgh", "320 Fort Duquesne Blvd");
  expect(result.geo.ids.parcel).toMatch(/^\d{4}[A-Z]\d{5}[0-9A-Z]{6}$/);
  expect(result.geo.ids.outside).toBeUndefined();
  expect(result.geo.neighborhood).toBe("Downtown");
  expect(result.building?.yearBuilt).toBeGreaterThan(1800);
  expect(result.building?.units).toBeGreaterThan(100);
  expect(result.building?.openIssues).not.toBeNull();
  expect(result.crime?.nearby).toBeGreaterThan(50);
  expect(result.crime?.nearbyPrevious).toBeGreaterThan(0);
  expect(result.crime?.categories.length).toBe(5);
  expect(result.noise).not.toBeNull();
});

test("Pittsburgh adapter finds new buildings near a Strip District apartment building", async () => {
  // The Yards at 3 Crossings, a rental building. The county records no year built for those, only a size band.
  const result = await exerciseAdapter(pittsburgh, "pittsburgh", "2645 Railroad St");
  expect(result.geo.ids.parcel).toMatch(/^\d{4}[A-Z]\d{5}[0-9A-Z]{6}$/);
  expect(result.building?.openIssues).not.toBeNull();
  expect(result.building?.notes.some((note) => note.label === "Size")).toBe(true);
  expect(result.construction?.projects.length).toBeGreaterThan(0);
  expect(result.construction?.projects.some((project) => project.stories !== null)).toBe(true);
});

test("Pittsburgh adapter does not grade a suburb on the city's records", async () => {
  // Dormont is its own borough with a Pittsburgh postal address, inside Stoop's bounding box.
  const result = await exerciseAdapter(pittsburgh, "pittsburgh", "2900 West Liberty Ave");
  expect(result.geo.ids.outside).toBe("Dormont");
  expect(result.crime).toBeNull();
  expect(result.noise).toBeNull();
  expect(result.construction).toBeNull();
  expect(result.building?.openIssues).toBeNull();
});
