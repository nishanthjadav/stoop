// The FEMA flood zone at a point, from the National Flood Hazard Layer (free, no key).
//
// The layer is FEMA's current effective flood insurance rate maps, joined into one national
// map and updated as new maps take effect, so it has no single data year.
//
// Limits worth knowing:
// - FEMA maps river and coastal flooding. Flooding from heavy rain overwhelming the sewers,
//   which is how many city basements flood, is mostly not on these maps.
// - The maps describe present-day conditions, with no allowance for sea-level rise.
// - Some places have no digital flood map at all, and the layer is simply empty there.
// - The service has a history of slow days and outages, so callers should expect it to fail sometimes.

import type { Source } from "../types";
import { getJson, UpstreamError } from "./http";

const LAYER = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28";

/**
 * How FEMA rates the flood hazard:
 * - "high": inside the 1%-annual-chance floodplain, which FEMA calls the special flood hazard
 *   area. Federally backed mortgages require flood insurance there.
 * - "moderate": outside it, but inside the 0.2%-annual-chance floodplain, behind a levee, or
 *   where the 1%-annual-chance flood is shallow.
 * - "minimal": outside both floodplains.
 * - "undetermined": FEMA has drawn the area but not studied its flood hazard.
 */
export type FloodRisk = "high" | "moderate" | "minimal" | "undetermined";

export interface FloodZone {
  risk: FloodRisk;
  /** One plain sentence fragment saying what the zone means. */
  summary: string;
  /** FEMA's zone code as published (`FLD_ZONE`), e.g. "AE", "VE", or "X". */
  zone: string;
  /** FEMA's zone subtype as published (`ZONE_SUBTY`), e.g. "0.2 PCT ANNUAL CHANCE FLOOD HAZARD". */
  subtype: string | null;
  source: Source;
}

interface ZoneAttributes {
  FLD_ZONE: string | null;
  ZONE_SUBTY: string | null;
}

interface QueryResponse {
  features?: { attributes: ZoneAttributes }[];
  error?: { code: number; message: string };
}

/**
 * Reads the hazard from the zone code. The layer also carries a yes-or-no flag for the special
 * flood hazard area (`SFHA_TF`), but it contradicts the zone code on some maps, and the zone
 * code is what FEMA's definitions rest on.
 */
function classify(zone: string, subtype: string | null): Pick<FloodZone, "risk" | "summary"> {
  // Zones A, AE, AH, AO, AR, and A99 (A1 to A30 on older maps) are the 1%-annual-chance
  // floodplain. V and VE are the same on an open coast, where waves add to the damage.
  if (/^V(E|\d+)?$/.test(zone)) {
    return {
      risk: "high",
      summary: "Inside the 1%-annual-chance coastal floodplain, with added risk from waves (special flood hazard area)",
    };
  }
  if (/^A(E|H|O|R|\d+)?$/.test(zone)) {
    return { risk: "high", summary: "Inside the 1%-annual-chance floodplain (special flood hazard area)" };
  }
  if (zone === "X") {
    if (subtype && /^0\.2 ?PCT/.test(subtype)) {
      return { risk: "moderate", summary: "Inside the 0.2%-annual-chance floodplain (moderate flood hazard)" };
    }
    if (subtype && /LEVEE/.test(subtype)) {
      return {
        risk: "moderate",
        summary: "Protected from the 1%-annual-chance flood by a levee (moderate flood hazard)",
      };
    }
    if (subtype && /^1 PCT/.test(subtype)) {
      return {
        risk: "moderate",
        summary: "Outside the special flood hazard area, with shallow or local flooding possible (moderate flood hazard)",
      };
    }
    return { risk: "minimal", summary: "Outside the 1% and 0.2%-annual-chance floodplains (minimal flood hazard)" };
  }
  // Zone D, open water, and areas left out of a study.
  return { risk: "undetermined", summary: "FEMA has not determined the flood hazard here" };
}

const MOST_SERIOUS_FIRST: FloodRisk[] = ["high", "moderate", "undetermined", "minimal"];

/**
 * The FEMA flood zone a point falls in. Returns null where FEMA has no digital flood map,
 * which says nothing about the risk. Throws if the service fails.
 */
export async function floodZone(lat: number, lng: number): Promise<FloodZone | null> {
  const url =
    `${LAYER}/query?geometry=${lng},${lat}&geometryType=esriGeometryPoint&inSR=4326` +
    "&spatialRel=esriSpatialRelIntersects&outFields=FLD_ZONE,ZONE_SUBTY&returnGeometry=false&f=json";
  const data = await getJson<QueryResponse>(url);
  // ArcGIS reports a failed query with status 200 and an error in the body.
  if (data.error || !data.features) {
    throw new UpstreamError(`hazards.fema.gov could not answer: ${data.error?.message ?? "no features in the reply"}`);
  }

  // A point on the line between two zones matches both: report the more serious one.
  const zones = data.features
    .map(({ attributes }) => {
      const zone = attributes.FLD_ZONE?.trim() ?? "";
      // Some maps spell a missing subtype as the text "<Null>".
      const subtype = attributes.ZONE_SUBTY?.trim().replace("<Null>", "") || null;
      return { zone, subtype, ...classify(zone, subtype) };
    })
    .filter(({ zone }) => zone !== "")
    .sort((a, b) => MOST_SERIOUS_FIRST.indexOf(a.risk) - MOST_SERIOUS_FIRST.indexOf(b.risk));
  const worst = zones[0];
  if (!worst) return null;
  return {
    ...worst,
    source: {
      name: "FEMA National Flood Hazard Layer",
      url: "https://www.fema.gov/flood-maps/national-flood-hazard-layer",
    },
  };
}
