// Small pure helpers shared by the data sources and the UI.

const EARTH_RADIUS_M = 6371008.8;

/** Great-circle distance in metres. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

/** A lat/lng box that contains a circle of `radiusM` around the point. */
export function boxAround(lat: number, lng: number, radiusM: number) {
  const dLat = (radiusM / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  return { south: lat - dLat, north: lat + dLat, west: lng - dLng, east: lng + dLng };
}

/** `2026-03-05T00:00:00` for a date, the form Socrata's floating timestamps compare against. */
export function floatingIso(date: Date): string {
  return date.toISOString().slice(0, 19);
}

export function daysAgo(days: number, from: Date = new Date()): Date {
  return new Date(from.getTime() - days * 86_400_000);
}

export function daysBetween(a: Date, b: Date): number {
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86_400_000));
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "March 2026" */
export function monthYear(date: Date): string {
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "January to September 2026", or "March 2025 to March 2026" across years. */
export function periodLabel(start: Date, end: Date): string {
  if (start.getUTCFullYear() === end.getUTCFullYear()) {
    return `${MONTHS[start.getUTCMonth()]} to ${MONTHS[end.getUTCMonth()]} ${end.getUTCFullYear()}`;
  }
  return `${monthYear(start)} to ${monthYear(end)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function formatInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

export function formatDollars(value: number): string {
  return `$${formatInt(value)}`;
}

/** "Example Street" from "EXAMPLE STREET". Leaves ordinal suffixes and short words readable. */
export function titleCase(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b([a-z])([a-z']*)/g, (_, first: string, rest: string) => first.toUpperCase() + rest)
    .replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_, n: string, suffix: string) => n + suffix.toLowerCase());
}

/** Minutes on foot for a straight-line distance, allowing for street layout. */
export function walkMinutes(metres: number): number {
  return Math.max(1, Math.round((metres * 1.25) / 80));
}

export function plural(count: number, one: string, many: string = `${one}s`): string {
  return `${formatInt(count)} ${count === 1 ? one : many}`;
}
