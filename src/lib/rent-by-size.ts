// Turns a ZIP code's typical asking rent, which covers every home size, into an estimate
// for one size.
//
// Zillow publishes one asking rent per ZIP code. The Census Bureau publishes what tenants
// pay by number of bedrooms, which is out of date as a rent level but says how sizes
// compare within a ZIP code. Multiplying the two gives today's asking rent for one size:
//
//   estimate = Zillow typical rent x (census rent for the size / census rent for all sizes)
//
// Where the census ratio for a ZIP code is missing, at the survey's ceiling, or outside a
// believable range (small samples and subsidised buildings produce a few), the middle
// ratio across the city's ZIP codes stands in. It is an estimate and is labelled as one.

import { bedroomRentRatio } from "./sources/census-zip";
import { zipAreas } from "./sources/rent";
import type { CityId } from "./types";

// The range a ratio must fall in to be believed, for a studio, then one, two, and three
// or more bedrooms. Across all six cities the middle ratios are about 0.8, 0.9, 1.05, and 1.2.
const BELIEVABLE: [number, number][] = [
  [0.55, 1.0],
  [0.75, 1.1],
  [0.9, 1.45],
  [1.0, 1.95],
];

function believable(ratio: number | null, size: number): ratio is number {
  return ratio !== null && ratio >= BELIEVABLE[size][0] && ratio <= BELIEVABLE[size][1];
}

const cityRatios = new Map<string, number | null>();

/** The middle believable ratio across a city's ZIP codes, or null if the city has none. */
function cityRatio(city: CityId, size: number): number | null {
  const key = `${city}|${size}`;
  if (!cityRatios.has(key)) {
    const ratios = zipAreas(city)
      .map((area) => bedroomRentRatio(area.zip, size))
      .filter((ratio): ratio is number => believable(ratio, size))
      .sort((a, b) => a - b);
    cityRatios.set(key, ratios.length ? ratios[Math.floor(ratios.length / 2)] : null);
  }
  return cityRatios.get(key) ?? null;
}

export interface SizedRent {
  /** Estimated asking rent for the size, dollars a month. */
  rent: number;
  /** The size's rent as a multiple of the all-sizes rent. */
  ratio: number;
  /** Whether the ratio is the ZIP code's own or the city's middle one. */
  from: "zip" | "city";
}

/**
 * The asking rent to expect for a home with `bedrooms` bedrooms (0 is a studio, 3 means
 * three or more) in a ZIP code whose typical rent for all sizes is `typical`. Null when
 * neither the ZIP code nor the city has a usable ratio.
 */
export function rentForSize(city: CityId, zip: string, typical: number, bedrooms: number): SizedRent | null {
  const size = Math.max(0, Math.min(3, Math.round(bedrooms)));
  const own = bedroomRentRatio(zip, size);
  const ratio = believable(own, size) ? own : cityRatio(city, size);
  if (ratio === null) return null;
  // Rounded to the nearest $10: the estimate is not accurate to the dollar.
  return { rent: Math.round((typical * ratio) / 10) * 10, ratio, from: believable(own, size) ? "zip" : "city" };
}
