// The EPA National Walkability Index for the census block group around a point (free, no key).
//
// The index runs from 1 (least walkable) to 20 (most walkable). EPA builds it from four
// measures in its Smart Location Database, each ranked 1 to 20 against every block group in
// the country: street intersection density and distance to transit count for a third each,
// and the mix of job types and the mix of jobs and homes count for a sixth each.
//
// Limits worth knowing:
// - It is one number for a whole block group (a few city blocks), not for the address.
// - The edition served here uses 2019 block group boundaries, 2018 population, and 2017 jobs.
// - It measures how the area is laid out, not sidewalks, crossings, hills, or safety.
// - The ranks are national, so nearly every block group in a big city scores high. It tells
//   a city from a suburb better than it tells one city block from the next.

import type { Source } from "../types";
import { getJson, UpstreamError } from "./http";

const LAYER = "https://geodata.epa.gov/arcgis/rest/services/OA/WalkabilityIndex/MapServer/0";
const YEAR = 2019;

/** EPA's own names for the four ranges of the index. */
export type WalkabilityLabel =
  | "Least walkable"
  | "Below average walkable"
  | "Above average walkable"
  | "Most walkable";

export interface Walkability {
  /** The index, from 1 (least walkable) to 20 (most walkable). */
  index: number;
  label: WalkabilityLabel;
  /** The four measures behind the index, each a national rank from 1 (worst for walking) to 20 (best). */
  components: {
    /** Street intersections per unit of land, leaving out junctions built only for cars. */
    intersectionDensity: number;
    /** Distance from the middle of the block group to the nearest transit stop. */
    transitProximity: number;
    /** How evenly local jobs are spread across eight kinds of employer. */
    employmentMix: number;
    /** How evenly the area is split between jobs and homes. */
    employmentHouseholdMix: number;
  };
  /** Metres to the nearest transit stop. Null when EPA found none within three quarters of a mile. */
  transitStopM: number | null;
  /** The 12-digit code of the 2019 census block group the index describes. */
  blockGroup: string;
  /** The year of the block group boundaries the edition is built on. */
  year: number;
  source: Source;
}

interface BlockGroupAttributes {
  GEOID10: string;
  NatWalkInd: number | null;
  D3B_Ranked: number;
  D4A_Ranked: number;
  D2B_Ranked: number;
  D2A_Ranked: number;
  D4A: number;
}

interface QueryResponse {
  features?: { attributes: BlockGroupAttributes }[];
  error?: { code: number; message: string };
}

/** The ranges EPA draws on its own map of the index. */
function labelFor(index: number): WalkabilityLabel {
  if (index <= 5.75) return "Least walkable";
  if (index <= 10.5) return "Below average walkable";
  if (index <= 15.25) return "Above average walkable";
  return "Most walkable";
}

/**
 * The walkability index of the block group a point falls in. Returns null when the point is
 * in no block group (open water, or outside the United States). Throws if the service fails.
 */
export async function walkability(lat: number, lng: number): Promise<Walkability | null> {
  const url =
    `${LAYER}/query?geometry=${lng},${lat}&geometryType=esriGeometryPoint&inSR=4326` +
    "&spatialRel=esriSpatialRelIntersects" +
    "&outFields=GEOID10,NatWalkInd,D3B_Ranked,D4A_Ranked,D2B_Ranked,D2A_Ranked,D4A&returnGeometry=false&f=json";
  const data = await getJson<QueryResponse>(url);
  // ArcGIS reports a failed query with status 200 and an error in the body.
  if (data.error || !data.features) {
    throw new UpstreamError(`geodata.epa.gov could not answer: ${data.error?.message ?? "no features in the reply"}`);
  }
  const group = data.features[0]?.attributes;
  if (!group || group.NatWalkInd === null) return null;
  return {
    index: Math.round(group.NatWalkInd * 10) / 10,
    label: labelFor(group.NatWalkInd),
    components: {
      intersectionDensity: group.D3B_Ranked,
      transitProximity: group.D4A_Ranked,
      employmentMix: group.D2B_Ranked,
      employmentHouseholdMix: group.D2A_Ranked,
    },
    // EPA writes -99999 when no stop is within reach.
    transitStopM: group.D4A >= 0 ? Math.round(group.D4A) : null,
    blockGroup: group.GEOID10,
    year: YEAR,
    source: {
      name: `EPA National Walkability Index (${YEAR})`,
      url: "https://www.epa.gov/smartgrowth/smart-location-mapping",
    },
  };
}
