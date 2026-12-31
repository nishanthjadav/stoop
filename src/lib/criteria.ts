// What someone is looking for on the Explore page, and how it travels in the URL.
// Safe for browser code.

import { MAX_MINUTES_OPTIONS, STAY_OPTIONS, travelModesIn } from "./constants";
import { first, parseCity } from "./params";
import type { CityId, Profile, TravelMode } from "./types";

/** How the areas are ordered: by overall fit, or by one thing alone. */
export type AreaSort = "match" | "commute" | "rent";

export const AREA_SORTS: { id: AreaSort; label: string }[] = [
  { id: "match", label: "Best match" },
  { id: "commute", label: "Shortest commute" },
  { id: "rent", label: "Lowest rent" },
];

export interface Criteria {
  city: CityId;
  /** Office address as typed, or "" for none. */
  office: string;
  /** Every way the person is willing to travel. Never empty. */
  modes: TravelMode[];
  maxMinutes: number;
  rentMax: number | null;
  /** 0 is a studio; 3 means three or more. */
  bedrooms: number;
  /** The shortest lease wanted, in months; 12 is a standard year or longer. */
  stayMonths: number;
  /** True: only areas inside both limits. False: near misses are included and flagged. */
  strict: boolean;
  sort: AreaSort;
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
  const office = "office" in params ? first(params.office) : (profile.officeAddress ?? "");
  const sort = AREA_SORTS.find((option) => option.id === first(params.sort))?.id ?? "match";
  return {
    city: "city" in params ? parseCity(params.city) : profile.officeCity,
    office,
    modes: modes.length ? modes : profile.travelModes,
    maxMinutes: MAX_MINUTES_OPTIONS.includes(max) ? max : profile.maxMinutes,
    rentMax: "rent" in params ? dollars(first(params.rent)) : profile.rentMax,
    bedrooms: /^[0-3]$/.test(first(params.beds)) ? Number(first(params.beds)) : profile.bedrooms,
    stayMonths: STAY_OPTIONS.find((option) => String(option.months) === first(params.stay))?.months ?? profile.stayMonths,
    strict: first(params.limits) !== "flexible",
    // Without an office there is no commute to sort by.
    sort: sort === "commute" && !office ? "match" : sort,
  };
}

/** The query string for a set of criteria, with any extra parameters added. */
export function criteriaQuery(criteria: Criteria, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams({
    city: criteria.city,
    office: criteria.office,
    max: String(criteria.maxMinutes),
    rent: criteria.rentMax ? String(criteria.rentMax) : "",
    beds: String(criteria.bedrooms),
    stay: String(criteria.stayMonths),
    limits: criteria.strict ? "hard" : "flexible",
    ...extra,
  });
  for (const mode of criteria.modes) query.append("mode", mode);
  if (criteria.sort !== "match") query.set("sort", criteria.sort);
  return query.toString();
}
