import { expect, test } from "vitest";
import { boston } from "@/lib/cities/boston";
import { exerciseAdapter } from "./helpers";

test("Boston adapter returns believable data for a large Mission Hill apartment building", async () => {
  const result = await exerciseAdapter(boston, "boston", "75 Saint Alphonsus Street");
  expect(result.geo.ids.parcel).toMatch(/^\d{10}$/);
  expect(result.building?.yearBuilt).toBeGreaterThan(1800);
  expect(result.building?.openIssues).not.toBeNull();
  expect(result.crime?.nearby).toBeGreaterThan(0);
  expect(result.crime?.nearbyPrevious).toBeGreaterThan(0);
});

test("Boston adapter finds new buildings near City Hall", async () => {
  const result = await exerciseAdapter(boston, "boston", "1 City Hall Square");
  expect(result.geo.ids.parcel).toMatch(/^\d{10}$/);
  expect(result.construction?.projects.length).toBeGreaterThan(0);
});
