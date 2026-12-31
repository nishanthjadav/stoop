import { expect, test } from "vitest";
import { bedroomRentRatio, censusFor, censusSources } from "@/lib/sources/census-zip";

// These read the real data/census.json. They check facts that hold from one survey
// release to the next, not exact dollar figures, so a yearly refresh does not break them.

test("the file says which survey release and HUD fiscal year it holds", () => {
  expect(censusSources.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(censusSources.survey.release).toMatch(/^\d{4}-\d{4}$/);
  expect(censusSources.hud.fiscalYear).toBeGreaterThanOrEqual(2026);
});

test("a residential ZIP code has rents by size, housing facts, and HUD rents", () => {
  const sunnyside = censusFor("11104");
  expect(sunnyside).not.toBeNull();
  if (!sunnyside) return;
  expect(sunnyside.rentAll).toBeGreaterThan(1000);
  expect(sunnyside.rentByBedroom).toHaveLength(5);
  const [studio, one, two] = sunnyside.rentByBedroom as number[];
  expect(studio).toBeLessThan(one);
  expect(one).toBeLessThan(two);
  for (const fraction of [sunnyside.vacancyRate, sunnyside.renterShare, sunnyside.rentBurdenedShare]) {
    expect(fraction).toBeGreaterThanOrEqual(0);
    expect(fraction).toBeLessThanOrEqual(1);
  }
  expect(sunnyside.renterShare).toBeGreaterThan(0.5);
  expect(sunnyside.medianIncome).toBeGreaterThan(30_000);
  expect(sunnyside.topCoded).toBeUndefined();
  expect(sunnyside.hud).toHaveLength(5);
  expect(sunnyside.hud?.[0]).toBeLessThan(sunnyside.hud?.[4] ?? 0);
});

test("a ZIP code the survey has no area for, or one outside Stoop's cities, has no facts", () => {
  // 10118 is the Empire State Building: a ZIP code with no ZIP Code Tabulation Area.
  expect(censusFor("10118")).toBeNull();
  expect(censusFor("90210")).toBeNull();
  expect(bedroomRentRatio("10118", 1)).toBeNull();
  expect(bedroomRentRatio("90210", 1)).toBeNull();
});

test("the ratio is the median for that size over the median for all sizes", () => {
  for (const zip of ["11104", "60657", "15213"]) {
    const entry = censusFor(zip);
    expect(entry).not.toBeNull();
    if (!entry) continue;
    for (const bedrooms of [0, 1, 2, 3]) {
      expect(bedroomRentRatio(zip, bedrooms)).toBe((entry.rentByBedroom[bedrooms] as number) / (entry.rentAll as number));
    }
    expect(bedroomRentRatio(zip, 0)).toBeLessThan(1);
    expect(bedroomRentRatio(zip, 3)).toBeGreaterThan(1);
  }
});

test("three bedrooms stands for three or more, and other sizes are refused", () => {
  expect(bedroomRentRatio("60657", 4)).toBe(bedroomRentRatio("60657", 3));
  expect(bedroomRentRatio("60657", 6)).toBe(bedroomRentRatio("60657", 3));
  expect(bedroomRentRatio("60657", -1)).toBeNull();
  expect(bedroomRentRatio("60657", 1.5)).toBeNull();
});

test("a median at the survey's ceiling is kept as the ceiling, flagged, and gives no ratio", () => {
  // SoHo: studios and one-bedrooms have a median, and larger homes are "at least $3,500".
  const soho = censusFor("10012");
  expect(soho?.topCoded?.rentAll).toBeUndefined();
  expect(soho?.topCoded?.rentByBedroom).toContain(2);
  expect(soho?.rentByBedroom[2]).toBe(3500);
  expect(bedroomRentRatio("10012", 0)).toBeLessThan(1);
  expect(bedroomRentRatio("10012", 2)).toBeNull();

  // Tribeca: the median for all sizes is itself at the ceiling, so no size has a ratio.
  const tribeca = censusFor("10007");
  expect(tribeca?.topCoded?.rentAll).toBe(true);
  expect(tribeca?.rentAll).toBe(3500);
  for (const bedrooms of [0, 1, 2, 3]) expect(bedroomRentRatio("10007", bedrooms)).toBeNull();
});

test("a size with no median gives no ratio", () => {
  // Mount Washington in Pittsburgh has too few studios for the survey to publish a median.
  expect(censusFor("15211")?.rentByBedroom[0]).toBeNull();
  expect(bedroomRentRatio("15211", 0)).toBeNull();
  expect(bedroomRentRatio("15211", 1)).not.toBeNull();
});
