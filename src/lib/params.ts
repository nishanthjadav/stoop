// Reading and building the query strings that identify a report. Safe for browser code.

import { isCityId } from "./cities/meta";
import { DEFAULT_CITY, FACINGS } from "./constants";
import type { CityId, Facing, UnitSettings } from "./types";

type Params = Record<string, string | string[] | undefined>;

/** The first value of a query parameter, trimmed and capped at 200 characters. */
export function first(value: string | string[] | undefined): string {
  return ((Array.isArray(value) ? value[0] : value)?.trim() ?? "").slice(0, 200);
}

function wholeNumber(raw: string, min: number, max: number): number | null {
  const cleaned = raw.replace(/[$,\s]/g, "");
  if (!cleaned) return null;
  const value = Math.round(Number(cleaned));
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

export function parseCity(value: string | string[] | undefined): CityId {
  const city = first(value);
  return isCityId(city) ? city : DEFAULT_CITY;
}

export function parseUnit(params: Params, suffix = ""): UnitSettings {
  const facing = first(params[`facing${suffix}`]).toUpperCase();
  return {
    floor: wholeNumber(first(params[`floor${suffix}`]), 1, 150),
    facing: FACINGS.some((f) => f.id === facing) ? (facing as Facing) : null,
    askingRent: wholeNumber(first(params[`rent${suffix}`]), 1, 100_000),
  };
}

export function reportHref(city: CityId, address: string, unit?: Partial<UnitSettings>): string {
  const query = new URLSearchParams({ city, address });
  if (unit?.floor) query.set("floor", String(unit.floor));
  if (unit?.facing) query.set("facing", unit.facing);
  if (unit?.askingRent) query.set("rent", String(unit.askingRent));
  return `/report?${query}`;
}

export function compareHref(
  a?: { city: CityId; address: string },
  b?: { city: CityId; address: string },
): string {
  const query = new URLSearchParams();
  if (a) {
    query.set("ac", a.city);
    query.set("a", a.address);
  }
  if (b) {
    query.set("bc", b.city);
    query.set("b", b.address);
  }
  const text = query.toString();
  return text ? `/compare?${text}` : "/compare";
}
