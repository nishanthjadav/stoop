// Values shared by server and browser code. Keep this file free of server-only imports.

import type { CityId, Facing, Profile, TopicId, TravelMode } from "./types";

export const TOPIC_IDS: TopicId[] = [
  "commute", "rent", "safety", "neighborhood", "light", "noise", "building", "coming",
];

export const TRAVEL_MODES: { id: TravelMode; label: string }[] = [
  { id: "transit", label: "Transit" },
  { id: "bike", label: "Bike" },
  { id: "walk", label: "Walk" },
  { id: "car", label: "Car" },
];

/** The valid travel modes in a list of values, without repeats, in display order. */
export function travelModesIn(values: readonly unknown[]): TravelMode[] {
  return TRAVEL_MODES.map((mode) => mode.id).filter((id) => values.includes(id));
}

export const FACINGS: { id: Facing; label: string }[] = [
  { id: "N", label: "North" },
  { id: "NE", label: "North-east" },
  { id: "E", label: "East" },
  { id: "SE", label: "South-east" },
  { id: "S", label: "South" },
  { id: "SW", label: "South-west" },
  { id: "W", label: "West" },
  { id: "NW", label: "North-west" },
];

export const MAX_MINUTES_OPTIONS = [20, 25, 30, 35, 45, 60, 75, 90];

export const MAX_PRIORITIES = 3;

/** Home sizes, indexed by the number of bedrooms (0 is a studio, 3 is three or more). */
export const BEDROOM_LABELS = ["Studio", "1 bedroom", "2 bedrooms", "3 or more"];

/**
 * How long someone plans to stay. `months` is the shortest lease they would take. Anything
 * under a year is a short stay, which standard listings rarely offer.
 */
export const STAY_OPTIONS: { months: number; label: string }[] = [
  { months: 12, label: "A year or more" },
  { months: 6, label: "6 to 11 months" },
  { months: 3, label: "3 to 5 months" },
  { months: 1, label: "1 to 2 months" },
];

export const isShortStay = (stayMonths: number) => stayMonths < 12;

export const stayLabel = (stayMonths: number) =>
  STAY_OPTIONS.find((option) => option.months === stayMonths)?.label ?? STAY_OPTIONS[0].label;

export const DEFAULT_CITY: CityId = "nyc";

export const DEFAULT_PROFILE: Profile = {
  officeCity: DEFAULT_CITY,
  officeAddress: null,
  officeLat: null,
  officeLng: null,
  travelModes: ["transit"],
  maxMinutes: 35,
  rentMin: null,
  rentMax: null,
  bedrooms: 1,
  stayMonths: 12,
  priorities: [],
  alerts: false,
};
