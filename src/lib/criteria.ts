// What someone is looking for on the Explore page, and how it travels in the URL.
// Safe for browser code.

import { MAX_MINUTES_OPTIONS, travelModesIn } from "./constants";
import { first, parseCity } from "./params";
import type { CityId, Profile, TravelMode } from "./types";

export interface Criteria {
  city: CityId;
  /** Office address as typed, or "" for none. */
  office: string;
  /** Every way the person is willing to travel. Never empty. */
  modes: TravelMode[];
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

/** "transit", "transit or bike", "transit, bike, or driving". */
export function modeWords(modes: TravelMode[]): string {
  const words = modes.map((mode) => MODE_WORDS[mode]);
  if (words.length <= 2) return words.join(" or ");
  return `${words.slice(0, -1).join(", ")}, or ${words[words.length - 1]}`;
}

function dollars(raw: string): number | null {
  const value = Math.round(Number(raw.replace(/[$,\s]/g, "")));
  return raw.trim() !== "" && Number.isFinite(value) && value > 0 && value <= 100_000 ? value : null;
}

/** Anything in the URL wins; otherwise a signed-in user's saved profile fills the gaps. */
export function parseCriteria(params: Record<string, string | string[] | undefined>, profile: Profile): Criteria {
  // Several ways to travel arrive as a repeated parameter: mode=transit&mode=bike.
  const modes = travelModesIn([params.mode].flat());
  const max = Number(first(params.max));
  return {
    city: "city" in params ? parseCity(params.city) : profile.officeCity,
    office: "office" in params ? first(params.office) : (profile.officeAddress ?? ""),
    modes: modes.length ? modes : profile.travelModes,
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
    max: String(criteria.maxMinutes),
    rent: criteria.rentMax ? String(criteria.rentMax) : "",
    limits: criteria.strict ? "hard" : "flexible",
    ...extra,
  });
  for (const mode of criteria.modes) query.append("mode", mode);
  return query.toString();
}
