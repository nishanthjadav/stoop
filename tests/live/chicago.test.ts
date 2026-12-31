import { expect, test } from "vitest";
import { chicago } from "@/lib/cities/chicago";
import { exerciseAdapter } from "./helpers";

test("Chicago adapter returns believable data for a large West Loop apartment building", async () => {
  const result = await exerciseAdapter(chicago, "chicago", "555 W Madison St");
  expect(result.crime?.nearby).toBeGreaterThan(50);
  expect(result.crime?.categories.length).toBe(5);
  expect(result.noise).not.toBeNull();
  expect(result.building?.yearBuilt).toBeGreaterThan(1800);
  expect(result.building?.floors).toBeGreaterThan(10);
  expect(result.building?.openIssues).not.toBeNull();
});

test("Chicago adapter finds new buildings near a Fulton Market address", async () => {
  const result = await exerciseAdapter(chicago, "chicago", "800 W Fulton Market");
  expect(result.construction?.projects.length).toBeGreaterThan(0);
  expect(result.construction?.projects.some((project) => project.stories !== null)).toBe(true);
});
