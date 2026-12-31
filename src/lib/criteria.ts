// What someone is looking for on the Explore page, and how it travels in the URL.
// Safe for browser code.

import { MAX_MINUTES_OPTIONS, TRAVEL_MODES } from "./constants";
import { first, parseCity } from "./params";
import type { CityId, Profile, TravelMode } from "./types";

export interface Criteria {
  city: CityId;
  /** Office address as typed, or "" for none. */
  office: string;
  mode: TravelMode;
  maxMinutes: number;
  rentMax: number | null;
  /** True: only areas inside both limits. False: near misses are included and flagged. */
  strict: boolean;
}

export const MODE_WORDS: Record<TravelMode, string> = {
  transit: "transit",
  bike: "bike",
  walk: "walking",
  car: "driving",
};

function dollars(raw: string): number | null {
  const value = Math.round(Number(raw.replace(/[$,\s]/g, "")));
  return raw.trim() !== "" && Number.isFinite(value) && value > 0 && value <= 100_000 ? value : null;
}

/** Anything in the URL wins; otherwise a signed-in user's saved profile fills the gaps. */
export function parseCriteria(params: Record<string, string | string[] | undefined>, profile: Profile): Criteria {
  const mode = first(params.mode);
  const max = Number(first(params.max));
  return {
    city: "city" in params ? parseCity(params.city) : profile.officeCity,
    office: "office" in params ? first(params.office) : (profile.officeAddress ?? ""),
    mode: TRAVEL_MODES.some((m) => m.id === mode) ? (mode as TravelMode) : profile.travelMode,
    maxMinutes: MAX_MINUTES_OPTIONS.includes(max) ? max : profile.maxMinutes,
    rentMax: "rent" in params ? dollars(first(params.rent)) : profile.rentMax,
    strict: first(params.limits) !== "flexible",
  };
}

/** The query string for a set of criteria, with any extra parameters added. */
export function criteriaQuery(criteria: Criteria, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams({
    city: criteria.city,
    office: criteria.office,
    mode: criteria.mode,
    max: String(criteria.maxMinutes),
    rent: criteria.rentMax ? String(criteria.rentMax) : "",
    limits: criteria.strict ? "hard" : "flexible",
    ...extra,
  });
  return query.toString();
}
