import { expect, test } from "vitest";
import { rentForSize } from "@/lib/rent-by-size";
import { bedroomRentRatio } from "@/lib/sources/census-zip";

test("a studio or one-bedroom is estimated below the all-sizes rent, and larger homes above", () => {
  // Sunnyside, Queens: the census has a ratio for every size.
  const studio = rentForSize("nyc", "11104", 2858, 0)!;
  const one = rentForSize("nyc", "11104", 2858, 1)!;
  const two = rentForSize("nyc", "11104", 2858, 2)!;
  const three = rentForSize("nyc", "11104", 2858, 3)!;
  expect(studio.from).toBe("zip");
  expect(studio.rent).toBeLessThan(one.rent);
  expect(one.rent).toBeLessThanOrEqual(2858);
  expect(two.rent).toBeGreaterThan(2858);
  expect(three.rent).toBeGreaterThan(two.rent);
  expect(studio.rent % 10).toBe(0);
});

test("where the ZIP code's own ratio is unusable, the city's middle ratio stands in", () => {
  // SoHo's two-bedroom median is at the survey's ceiling, so it has no ratio of its own.
  expect(bedroomRentRatio("10012", 2)).toBeNull();
  const two = rentForSize("nyc", "10012", 5057, 2)!;
  expect(two.from).toBe("city");
  expect(two.ratio).toBeGreaterThan(0.9);
  expect(two.ratio).toBeLessThan(1.45);
  // A ZIP code the census does not know still gets the city's ratio.
  expect(rentForSize("nyc", "10118", 4000, 1)?.from).toBe("city");
});

test("an unbelievable ratio from a small sample is not used", () => {
  // 94127: the census records a studio median of about a tenth of the all-sizes median.
  const raw = bedroomRentRatio("94127", 0);
  if (raw !== null) expect(raw).toBeLessThan(0.55);
  const studio = rentForSize("sf", "94127", 4500, 0)!;
  expect(studio.from).toBe("city");
  expect(studio.rent).toBeGreaterThan(4500 * 0.55);
});
