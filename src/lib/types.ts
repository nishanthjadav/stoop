// Shared types for Stoop. Everything here is plain data so it can cross the
// server/client boundary and be stored by `use cache`.

export type CityId = "nyc" | "sf" | "chicago" | "boston" | "philly" | "pittsburgh";

export type TopicId =
  | "commute"
  | "rent"
  | "safety"
  | "neighborhood"
  | "light"
  | "noise"
  | "building"
  | "coming";

export type TravelMode = "transit" | "bike" | "walk" | "car";

export type Facing = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

export interface Source {
  /** Short name shown to the reader, e.g. "NYPD complaint data". */
  name: string;
  /** Public page for the dataset, when there is one. */
  url?: string;
}

export interface Tract {
  geoid: string;
  /** 2020 census population of the tract. */
  population: number;
  /** Land area of the tract in square metres. */
  landSqM: number;
}

export interface Geo {
  city: CityId;
  /** What the user typed. */
  input: string;
  /** Normalised address returned by the geocoder. */
  label: string;
  lat: number;
  lng: number;
  zip: string | null;
  tract: Tract | null;
  /** City-specific identifiers, e.g. NYC `bbl` and `bin`, SF `blocklot`. */
  ids: Record<string, string>;
  neighborhood: string | null;
}

/** Counts of reported crime near the address, with what is needed to compare against the city. */
export interface CrimeStats {
  radiusM: number;
  /** Human description of the period counted, e.g. "January to September 2026". */
  periodLabel: string;
  /** Length of the period in days, used to annualise. */
  periodDays: number;
  /** Incidents within `radiusM` during the period. */
  nearby: number;
  /** Incidents within `radiusM` during the same-length period one year earlier, when the city publishes it. */
  nearbyPrevious: number | null;
  /** Incidents in the whole city during the period. */
  cityTotal: number;
  /** Largest categories nearby, most common first. */
  categories: { label: string; count: number }[];
  source: Source;
}

/** Counts of noise complaints near the address. */
export interface NoiseStats {
  radiusM: number;
  periodLabel: string;
  periodDays: number;
  nearby: number;
  cityTotal: number;
  categories: { label: string; count: number }[];
  source: Source;
}

export interface BuildingNote {
  label: string;
  value: string;
  /** True when this note counts against the building. */
  bad?: boolean;
}

/** What the city's records say about the building itself. */
export interface BuildingFacts {
  yearBuilt: number | null;
  floors: number | null;
  units: number | null;
  owner: string | null;
  /** Open violations or complaints on record; null when the city has no such record. */
  openIssues: number | null;
  /** The subset of `openIssues` the city classes as hazardous or serious. */
  seriousIssues: number | null;
  /** What `openIssues` counts, e.g. "open housing violations". */
  issueLabel: string;
  /** Extra city-specific findings, e.g. heat complaints, scaffolding, eviction notices. */
  notes: BuildingNote[];
  sources: Source[];
}

export interface Project {
  /** One-line description, e.g. "New 12-story building, 84 homes". */
  label: string;
  address: string | null;
  lat: number;
  lng: number;
  stories: number | null;
  units: number | null;
  /** ISO date the permit or application was filed. */
  filed: string | null;
  status: string | null;
  distanceM: number;
}

/** New buildings and major works permitted near the address. */
export interface ConstructionStats {
  radiusM: number;
  /** e.g. "filed since January 2024". */
  sinceLabel: string;
  projects: Project[];
  source: Source;
}

export interface CityAdapter {
  id: CityId;
  /** Add city-specific identifiers to a geocoded address. Must not throw for a valid address. */
  enrich?(geo: Geo): Promise<Geo>;
  /** Each of these returns null when the city does not publish the data. They may throw on a failed request. */
  /** `radiusM` widens the search, e.g. to cover a whole ZIP code; adapters default to 400 m. */
  crime(geo: Geo, radiusM?: number): Promise<CrimeStats | null>;
  noise(geo: Geo): Promise<NoiseStats | null>;
  building(geo: Geo): Promise<BuildingFacts | null>;
  construction(geo: Geo): Promise<ConstructionStats | null>;
}

export interface Place {
  kind:
    | "restaurant"
    | "cafe"
    | "bar"
    | "supermarket"
    | "pharmacy"
    | "laundry"
    | "park"
    | "station"
    | "bus";
  name: string | null;
  lat: number;
  lng: number;
  distanceM: number;
}

export interface NearbyPlaces {
  radiusM: number;
  places: Place[];
}

export interface RentSeries {
  /** ZIP code the series is for. */
  zip: string;
  /** Monthly typical asking rent, oldest first: [YYYY-MM, dollars]. */
  rent: [string, number][];
  /** Monthly typical home value, oldest first. */
  homeValue: [string, number][];
  cityRent: [string, number][];
  cityHomeValue: [string, number][];
}

export interface CommuteResult {
  minutes: number;
  mode: TravelMode;
  /** True when this came from a routing service, false when it is Stoop's distance-based estimate. */
  routed: boolean;
  /** Short description such as "Q train, no transfer" when routed. */
  summary: string | null;
  /** The routing service that worked it out, when one did. */
  source?: Source;
  distanceKm: number;
}

export interface SunHours {
  /** Hours of direct sun the window could get on the shortest day, ignoring neighbouring buildings. */
  december: number;
  june: number;
  /** Clock times the sun is on the window in December, e.g. "1:10pm to 4:30pm". */
  decemberWindow: string | null;
}

/** A graded topic as shown on the report. */
export interface Topic {
  id: TopicId;
  title: string;
  /** "ok" has a score; "needs-input" needs something from the user; "unavailable" has no data for this city; "error" failed to load. */
  status: "ok" | "needs-input" | "unavailable" | "error";
  score: number | null;
  grade: string | null;
  /** The headline figure on its own, e.g. "32 min" or "41". */
  headline: string | null;
  /** One short line that completes the headline, e.g. "complaints nearby in the last 12 months". */
  detail: string;
  /** The finding in a few words that make sense alone, e.g. "41 noise complaints". Used when comparing. */
  summary: string | null;
  /** Rows for the topic's own tab. */
  facts: { label: string; value: string; note?: string; bad?: boolean }[];
  sources: Source[];
}

export interface UnitSettings {
  floor: number | null;
  facing: Facing | null;
  /** Asking rent for this unit, if the user typed it. */
  askingRent: number | null;
}

export interface Profile {
  /** City the office address is in; it may differ from the address being graded. */
  officeCity: CityId;
  officeAddress: string | null;
  officeLat: number | null;
  officeLng: number | null;
  /** Every way the person is willing to travel. Never empty: the commute uses the fastest. */
  travelModes: TravelMode[];
  maxMinutes: number;
  rentMin: number | null;
  rentMax: number | null;
  /** 0 is a studio; 3 means three or more. */
  bedrooms: number;
  /** The shortest lease the person wants, in months. 12 means a standard year or longer. */
  stayMonths: number;
  priorities: TopicId[];
  alerts: boolean;
}

export interface MapData {
  stations: Place[];
  food: Place[];
  projects: Project[];
}

export interface Report {
  geo: Geo;
  overall: number | null;
  verdict: string;
  topics: Topic[];
  map: MapData;
  rentSeries: RentSeries | null;
  unit: UnitSettings;
}
