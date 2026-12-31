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
  priorities: [],
  alerts: false,
};
