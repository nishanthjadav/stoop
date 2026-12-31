import { expect, test } from "vitest";
import { nyc } from "@/lib/cities/nyc";
import { exerciseAdapter } from "./helpers";

test("New York adapter returns believable data for a Bronx apartment building", async () => {
  const result = await exerciseAdapter(nyc, "nyc", "85 McClellan Street, Bronx");
  expect(result.geo.ids.bbl).toMatch(/^\d{10}$/);
  expect(result.building?.yearBuilt).toBeGreaterThan(1800);
  expect(result.building?.openIssues).not.toBeNull();
});

test("New York adapter finds new buildings near a Midtown address", async () => {
  const result = await exerciseAdapter(nyc, "nyc", "350 5th Ave");
  expect(result.construction?.projects.length).toBeGreaterThan(0);
});
