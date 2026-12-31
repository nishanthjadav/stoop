// Rent by number of bedrooms and a few housing facts for each ZIP code, from the US Census
// Bureau's American Community Survey and HUD's Small Area Fair Market Rents.
// data/census.json is built by scripts/fetch-census.mjs, which explains both sources.
//
// The survey's rents are medians of what every renter household pays, averaged over five
// years, so they sit well below today's asking rents. Their use here is the ratio between
// sizes within one ZIP code, which turns an asking rent for all sizes into one per size.

import censusData from "../../../data/census.json";

export interface ZipCensus {
  /** Median monthly rent plus utilities across all sizes, in dollars. */
  rentAll: number | null;
  /** The same median for a studio, one, two, and three bedrooms, then four or more. */
  rentByBedroom: (number | null)[];
  /** Homes for rent as a share of all rented or rentable homes, 0 to 1. */
  vacancyRate: number | null;
  /** Share of occupied homes that are rented, 0 to 1. */
  renterShare: number | null;
  /** Median household income in dollars a year. */
  medianIncome: number | null;
  /** Share of renter households paying 30% or more of their income in rent, 0 to 1. */
  rentBurdenedShare: number | null;
  /**
   * Figures at the survey's ceiling ($3,500 for rent, $250,000 for income). Each is stored
   * as the ceiling and means "at least this much". `rentByBedroom` lists positions in the
   * array above. Absent when nothing is at the ceiling.
   */
  topCoded?: { rentAll?: boolean; rentByBedroom?: number[]; medianIncome?: boolean };
  /**
   * HUD's Small Area Fair Market Rent for a studio and for one to four bedrooms: the 40th
   * percentile rent plus utilities paid by recent movers. HUD caps it at 150% of the
   * figure for the metropolitan area, so a city's most expensive ZIP codes share one set.
   */
  hud?: number[];
  /** The fiscal year of `hud`, when it is newer than the file's general HUD year. */
  hudYear?: number;
}

interface CensusFile {
  updated: string;
  source: { name: string; url: string; release: string };
  hudSource: { name: string; url: string; fiscalYear: number | null };
  zips: Record<string, ZipCensus>;
}

const data = censusData as unknown as CensusFile;

/** When the file was built and which survey release and HUD fiscal year it holds. */
export const censusSources = { updated: data.updated, survey: data.source, hud: data.hudSource };

/** The census facts for a ZIP code, or null when the survey has no area for it. */
export function censusFor(zip: string): ZipCensus | null {
  return data.zips[zip] ?? null;
}

/**
 * How the median rent for a home with this many bedrooms compares with the median for all
 * sizes in the same ZIP code: 0.8 means 20% cheaper. `bedrooms` runs from 0 (a studio) to
 * 3, and 3 or more uses the three-bedroom figure. Null when either median is missing or
 * at the survey's ceiling, because a ratio against "at least $3,500" means nothing.
 */
export function bedroomRentRatio(zip: string, bedrooms: number): number | null {
  const entry = censusFor(zip);
  if (!entry || !Number.isInteger(bedrooms) || bedrooms < 0) return null;
  const size = Math.min(bedrooms, 3);
  const rent = entry.rentByBedroom[size];
  if (rent === null || entry.rentAll === null) return null;
  if (entry.topCoded?.rentAll || entry.topCoded?.rentByBedroom?.includes(size)) return null;
  return rent / entry.rentAll;
}
