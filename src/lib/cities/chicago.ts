// Chicago adapter. Every dataset here is on the Chicago Data Portal (Socrata) and needs no key.
//
//   ijzp-q8t2  Crimes - 2001 to Present        reported crime, updated daily, about a week behind
//   fypr-ksnz  DOE Environmental Complaints    noise complaints to the Department of Environment
//   22u3-xenr  Building Violations             Department of Buildings violations since 2006
//   v6vf-nfxy  311 Service Requests            building complaints and rat complaints
//   syp8-uezg  Building Footprints             year built, stories and units (a 2015 snapshot)
//   crg5-4zyp  Building Code Scofflaw List     buildings with serious and chronic violations
//   ydr8-5enu  Building Permits                new buildings and additions
//
// Chicago has no tax-lot key in these files, so building records are matched by street address.
// See `parseAddress` and `building` for how that works and where it can miss.

import type {
  BuildingFacts,
  BuildingNote,
  CityAdapter,
  ConstructionStats,
  CrimeStats,
  Geo,
  NoiseStats,
  Project,
  Source,
} from "../types";
import { HOURS, memo, soda } from "../sources/http";
import {
  daysAgo,
  distanceM,
  floatingIso,
  monthYear,
  num,
  periodLabel,
  plural,
  titleCase,
} from "../util";

const HOST = "data.cityofchicago.org";
const CRIME_RADIUS_M = 400;
const NOISE_RADIUS_M = 200;
const CONSTRUCTION_RADIUS_M = 250;
const RAT_RADIUS_M = 100;
/** How far the geocoded point may sit from the city's own point for the same address. */
const ADDRESS_MATCH_RADIUS_M = 250;

async function crime(geo: Geo, radiusM: number = CRIME_RADIUS_M): Promise<CrimeStats> {
  const source = {
    name: "Chicago Police Department crime reports",
    url: "https://data.cityofchicago.org/Public-Safety/Crimes-2001-to-Present/ijzp-q8t2",
  };
  // The table leaves out the most recent seven days, so anchor the period on its newest record.
  // It holds every crime since 2001, so every query here is limited by date.
  // The newest record and the city-wide total are the same for every address, so both are
  // fetched once and reused for 12 hours.
  const [latest] = await memo("chicago:crime:latest", 12 * HOURS, () =>
    soda<{ latest?: string }>(HOST, "ijzp-q8t2", {
      select: "max(date) as latest",
      where: `date >= '${floatingIso(daysAgo(400))}'`,
    }),
  );
  if (!latest?.latest) throw new Error("Chicago crime data has no records from the last 400 days");
  const end = new Date(`${latest.latest.slice(0, 10)}T00:00:00Z`);
  // A full year ending on the newest record, so the count is not skewed by the season.
  const start = daysAgo(364, end);
  const previousStart = daysAgo(365, start);
  const previousEnd = daysAgo(365, end);
  const range = (from: Date, to: Date) =>
    `date between '${floatingIso(from)}' and '${floatingIso(to).slice(0, 10)}T23:59:59'`;
  // The police move each point to the middle of its block, so a crime can be counted up to
  // half a block in or out of the circle. About 1 in 500 records has no point and is only in the city total.
  const near = `within_circle(location, ${geo.lat}, ${geo.lng}, ${radiusM})`;

  const [categories, city, previous] = await Promise.all([
    soda<{ primary_type?: string; count: string }>(HOST, "ijzp-q8t2", {
      select: "primary_type, count(*) as count",
      where: `${near} AND ${range(start, end)}`,
      group: "primary_type",
      order: "count DESC",
      limit: 200,
    }),
    memo(`chicago:crime:city:${floatingIso(start)}`, 12 * HOURS, () =>
      soda<{ count: string }>(HOST, "ijzp-q8t2", { select: "count(*) as count", where: range(start, end) }),
    ),
    soda<{ count: string }>(HOST, "ijzp-q8t2", {
      select: "count(*) as count",
      where: `${near} AND ${range(previousStart, previousEnd)}`,
    }),
  ]);

  return {
    radiusM: radiusM,
    periodLabel: periodLabel(start, end),
    periodDays: 365,
    nearby: categories.reduce((sum, row) => sum + (num(row.count) ?? 0), 0),
    nearbyPrevious: num(previous[0]?.count),
    cityTotal: num(city[0]?.count) ?? 0,
    categories: categories
      .filter((row) => row.primary_type)
      .slice(0, 5)
      .map((row) => ({ label: titleCase(row.primary_type!), count: num(row.count) ?? 0 })),
    source,
  };
}

// Chicago's 311 file has one noise type, "Aircraft Noise Complaint", and every one of those is
// filed at O'Hare's own address, so it says nothing about a street. The only located noise data
// is the Department of Environment's complaint log, used here. It is real but thin: about 1,000
// complaints a year for the whole city (New York's 311 logs about 700 times that), mostly
// construction, loud music from businesses and building equipment. Noise from neighbours and
// streets goes to the police and is not published. Measured in December 2026, 90% of homes had
// no complaint within 200 m, so a count of zero here does not show that a street is quiet.
async function noise(geo: Geo): Promise<NoiseStats> {
  const start = daysAgo(365);
  const period = `complaint_type = 'Noise Complaint' AND complaint_date >= '${floatingIso(start)}'`;
  const [near, city] = await Promise.all([
    soda<{ count: string }>(HOST, "fypr-ksnz", {
      select: "count(*) as count",
      where: `${period} AND within_circle(location, ${geo.lat}, ${geo.lng}, ${NOISE_RADIUS_M})`,
    }),
    soda<{ count: string }>(HOST, "fypr-ksnz", { select: "count(*) as count", where: period }),
  ]);
  const nearby = num(near[0]?.count) ?? 0;
  return {
    radiusM: NOISE_RADIUS_M,
    periodLabel: "the last 12 months",
    periodDays: 365,
    nearby,
    cityTotal: num(city[0]?.count) ?? 0,
    // The city records a single type and describes each complaint only in free text.
    categories: nearby > 0 ? [{ label: "Reported to the Department of Environment", count: nearby }] : [],
    source: {
      name: "Chicago Department of Environment complaints",
      url: "https://data.cityofchicago.org/Environment-Sustainable-Development/DOE-Environmental-Complaints/fypr-ksnz",
    },
  };
}

const DIRECTIONS: Record<string, string> = {
  N: "N", NORTH: "N", S: "S", SOUTH: "S", E: "E", EAST: "E", W: "W", WEST: "W",
};

const STREET_TYPES: Record<string, string> = {
  ST: "ST", STREET: "ST", AVE: "AVE", AV: "AVE", AVENUE: "AVE", BLVD: "BLVD", BOULEVARD: "BLVD",
  DR: "DR", DRIVE: "DR", RD: "RD", ROAD: "RD", PL: "PL", PLACE: "PL", CT: "CT", COURT: "CT",
  PKWY: "PKWY", PARKWAY: "PKWY", TER: "TER", TERRACE: "TER", LN: "LN", LANE: "LN",
  HWY: "HWY", HIGHWAY: "HWY", PLZ: "PLZ", PLAZA: "PLZ", SQ: "SQ", SQUARE: "SQ", WAY: "WAY", ROW: "ROW",
};

interface Street {
  direction: string | null;
  /** Street name with spaces and punctuation removed, so "La Salle" and "LaSalle" are the same. */
  name: string;
  type: string | null;
}

interface StreetAddress extends Street {
  /** A single address has `low === high`; "1235-1241 W 81st St" is a range. */
  low: number;
  high: number;
}

function street(direction?: string | null, name?: string | null, type?: string | null): Street {
  return {
    direction: DIRECTIONS[(direction ?? "").trim().toUpperCase()] ?? null,
    name: (name ?? "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .replace(/^SAINT/, "ST")
      // The Census calls King Drive "Dr Martin Luther King Jr"; the city writes "Dr Martin L King Jr".
      .replace("MARTINLUTHERKING", "MARTINLKING"),
    type: STREET_TYPES[(type ?? "").trim().toUpperCase()] ?? null,
  };
}

/**
 * Splits "121 N La Salle St" (the geocoder's label, or an address in a city file) into a number,
 * direction, name and type. Directions and types may be spelled out ("North", "Street").
 * Returns null when the text does not start with a street number.
 */
function parseAddress(text: string): StreetAddress | null {
  const match = text
    .toUpperCase()
    .replace(/[.,]/g, " ")
    .trim()
    .match(/^(\d+)(?:\s*-\s*(\d+))?[A-Z]?\s+(.+)$/);
  if (!match) return null;
  const low = Number(match[1]);
  const high = match[2] ? Math.max(low, Number(match[2])) : low;
  const words = match[3].split(/\s+/);
  let direction: string | null = null;
  // In "2400 North Ave" the first word is the street itself, not a direction.
  const isWholeName = words.length === 2 && STREET_TYPES[words[1]] !== undefined;
  if (words.length > 1 && DIRECTIONS[words[0]] && !isWholeName) direction = words.shift()!;
  let type: string | null = null;
  if (words.length > 1 && STREET_TYPES[words[words.length - 1]]) type = words.pop()!;
  return { low, high, ...street(direction, words.join(" "), type) };
}

/**
 * Same street when the names agree and neither the direction nor the type disagrees. The type
 * matters on the South Side, where "W 81st St" and "W 81st Pl" run side by side with the same numbers.
 */
function sameStreet(a: Street, b: Street): boolean {
  if (!a.name || a.name !== b.name) return false;
  if (a.direction && b.direction && a.direction !== b.direction) return false;
  if (a.type && b.type && a.type !== b.type) return false;
  return true;
}

/** True when `number` is in the range and on the same side of the street (odd or even) as its start. */
function inRange(range: { low: number; high: number }, number: number): boolean {
  return number >= range.low && number <= range.high && (number - range.low) % 2 === 0;
}

interface ViolationAddressRow {
  street_direction?: string;
  street_name?: string;
  street_type?: string;
  property_group: string;
}

interface FootprintRow {
  f_add1?: string;
  t_add1?: string;
  pre_dir1?: string;
  st_name1?: string;
  st_type1?: string;
  stories?: string;
  no_stories?: string;
  no_of_unit?: string;
  year_built?: string;
}

interface ComplaintRow {
  street_direction?: string;
  street_name?: string;
  street_type?: string;
  count: string;
}

interface ScofflawRow {
  address?: string;
  secondary_address?: string;
  tertiary_address?: string;
  building_list_date: string;
}

interface ViolationSummary {
  open_recent?: string;
  open_older?: string;
  heat?: string;
}

/** Every street number from `low` to `high` on the same side of the street as `low`. */
function sameSideNumbers(low: number, high: number): number[] {
  const numbers: number[] = [];
  for (let n = low; n <= high; n += 2) numbers.push(n);
  return numbers;
}

/** A building's address range is ignored when it is longer than a city block (100 numbers). */
const MAX_RANGE_SPAN = 100;

// How an address is matched to the city's building files:
//
// 1. The geocoder's label is split into number, direction, street name and type.
// 2. The footprints file gives each building's address range ("1235 to 1241"), and so does the
//    scofflaw list. If the typed number falls in one, the whole range is treated as the building.
//    Inspectors file violations under any of a building's numbers, so this step matters.
// 3. Violations and 311 complaints are asked for rows with one of those street numbers within
//    250 m of the geocoded point, and a row is accepted when its street matches (see
//    `sameStreet`). The distance limit separates "50 E" from "50 W"; the street check separates
//    "555 W Madison" from "555 W Monroe".
// 4. Violations carry a `property_group` shared by the addresses on one lot, so violations filed
//    under the lot's other addresses (a corner building's side street) are counted too.
//
// Where it can miss:
// - A building with several numbers that has no footprint range (about 4 in 10 footprints have
//   no address, and nothing built after 2015 has a footprint) is only searched under the typed
//   number. Violations filed under its other numbers are not found and it can look clean.
//   The result carries a note when nothing at all was found.
// - A street the geocoder and the city spell differently, beyond spacing, "Saint" and King Drive.
// - Rows with no coordinates (about 1 in 1,000 violations) are not seen.
async function building(geo: Geo): Promise<BuildingFacts> {
  const issueLabel = "open building violations from the last 3 years";
  const sources: Source[] = [
    { name: "Chicago Department of Buildings violations", url: "https://data.cityofchicago.org/Buildings/Building-Violations/22u3-xenr" },
    { name: "Chicago 311 service requests", url: "https://data.cityofchicago.org/Service-Requests/311-Service-Requests/v6vf-nfxy" },
  ];
  const address = parseAddress(geo.label);
  if (!address) {
    return {
      yearBuilt: null,
      floors: null,
      units: null,
      owner: null,
      openIssues: null,
      seriousIssues: null,
      issueLabel,
      notes: [{ label: "City records", value: "This address has no street number, so it could not be matched to city building records." }],
      sources,
    };
  }
  const number = address.low;
  const threeYearsAgo = daysAgo(365 * 3);
  const since = floatingIso(threeYearsAgo);
  const yearAgo = floatingIso(daysAgo(365));
  const nearAddress = (column: string) =>
    `within_circle(${column}, ${geo.lat}, ${geo.lng}, ${ADDRESS_MATCH_RADIUS_M})`;

  const [footprints, scofflaws, rats] = await Promise.all([
    // The footprints file was last refreshed in August 2015. A year built does not change,
    // but buildings finished since then are missing, and many rows have no year or unit count.
    soda<FootprintRow>(HOST, "syp8-uezg", {
      select: "f_add1, t_add1, pre_dir1, st_name1, st_type1, stories, no_stories, no_of_unit, year_built",
      where: `bldg_statu = 'ACTIVE' AND f_add1 <= ${number} AND t_add1 >= ${number} AND ${nearAddress("the_geom")}`,
      limit: 200,
    }),
    // Published every March and September; each list is a few dozen buildings.
    soda<ScofflawRow>(HOST, "crg5-4zyp", {
      select: "address, secondary_address, tertiary_address, building_list_date",
      order: "building_list_date DESC",
      limit: 200,
    }),
    soda<{ count: string }>(HOST, "v6vf-nfxy", {
      select: "count(*) as count",
      where: `sr_short_code = 'SGA' AND duplicate = false AND created_date >= '${yearAgo}' AND within_circle(location, ${geo.lat}, ${geo.lng}, ${RAT_RADIUS_M})`,
    }),
  ]);

  // Several footprints can share an address (two towers, a garage). Describe the tallest.
  const floorsOf = (row: FootprintRow) => Math.max(num(row.stories) ?? 0, num(row.no_stories) ?? 0);
  const rangeOf = (row: FootprintRow) => ({ low: num(row.f_add1) ?? 0, high: num(row.t_add1) ?? 0 });
  const matched = footprints
    .filter(
      (row) =>
        sameStreet(address, street(row.pre_dir1, row.st_name1, row.st_type1)) && inRange(rangeOf(row), number),
    )
    .sort((a, b) => floorsOf(b) - floorsOf(a) || (num(b.year_built) ?? 0) - (num(a.year_built) ?? 0));
  const main = matched[0];
  const yearBuilt = matched.map((row) => num(row.year_built) ?? 0).find((year) => year > 1800) ?? null;
  const floors = main && floorsOf(main) > 0 ? floorsOf(main) : null;
  const units = main && (num(main.no_of_unit) ?? 0) > 0 ? num(main.no_of_unit) : null;
  if (yearBuilt !== null || floors !== null || units !== null) {
    sources.push({ name: "Chicago building footprints (2015)", url: "https://data.cityofchicago.org/Buildings/Building-Footprints/syp8-uezg" });
  }

  const newestList = scofflaws[0]?.building_list_date;
  const scofflawEntry = scofflaws
    .filter((row) => row.building_list_date === newestList)
    .flatMap((row) => [row.address, row.secondary_address, row.tertiary_address])
    .map((text) => (text ? parseAddress(text) : null))
    .find((entry) => entry !== null && sameStreet(address, entry) && inRange(entry, number));

  // Every street number the building is known by, on the typed number's side of the street.
  const ranges = [...matched.map(rangeOf), ...(scofflawEntry ? [scofflawEntry] : [])].filter(
    (range) => range.high - range.low <= MAX_RANGE_SPAN,
  );
  const numbers = sameSideNumbers(
    Math.min(number, ...ranges.map((range) => range.low)),
    Math.max(number, ...ranges.map((range) => range.high)),
  );

  const [violationAddresses, complaints] = await Promise.all([
    soda<ViolationAddressRow>(HOST, "22u3-xenr", {
      select: "street_direction, street_name, street_type, property_group",
      where: `street_number in (${numbers.join(", ")}) AND ${nearAddress("location")}`,
      group: "street_direction, street_name, street_type, property_group",
    }),
    // "Building Violation" (BBA) and "Buildings - Plumbing Violation" (BBC) are what a tenant
    // files with 311 about the building. The file starts in July 2018.
    soda<ComplaintRow>(HOST, "v6vf-nfxy", {
      select: "street_direction, street_name, street_type, count(*) as count",
      where: `sr_short_code in ('BBA', 'BBC') AND duplicate = false AND created_date >= '${since}' AND street_number in (${numbers.map((n) => `'${n}'`).join(", ")}) AND ${nearAddress("location")}`,
      group: "street_direction, street_name, street_type",
    }),
  ]);

  const groups = [
    ...new Set(
      violationAddresses
        .filter((row) => sameStreet(address, street(row.street_direction, row.street_name, row.street_type)))
        .map((row) => num(row.property_group))
        .filter((group): group is number => group !== null),
    ),
  ];
  // "Heat" is CN132016, failing to heat a home adequately, and PL154017, no hot water at a fixture.
  const [summary] = groups.length
    ? await soda<ViolationSummary>(HOST, "22u3-xenr", {
        select: [
          `sum(case(violation_status = 'OPEN' AND violation_date >= '${since}', 1, true, 0)) as open_recent`,
          `sum(case(violation_status = 'OPEN' AND violation_date < '${since}', 1, true, 0)) as open_older`,
          `sum(case(violation_code in ('CN132016', 'PL154017') AND violation_date >= '${since}', 1, true, 0)) as heat`,
        ].join(", "),
        where: `property_group in (${groups.join(", ")})`,
      })
    : [undefined];

  const notes: BuildingNote[] = [];

  if (scofflawEntry && newestList) {
    notes.push({
      label: "Scofflaw list",
      value: `On the city's Building Code Scofflaw List of ${monthYear(new Date(newestList))}, for serious and chronic violations`,
      bad: true,
    });
    sources.push({ name: "Chicago Building Code Scofflaw List", url: "https://data.cityofchicago.org/Buildings/Building-Code-Scofflaw-List/crg5-4zyp" });
  }

  if (summary) {
    const heat = num(summary.heat) ?? 0;
    notes.push({
      label: "Heat and hot water",
      value: heat === 0 ? "No violations cited in 3 years" : `${plural(heat, "violation")} cited in 3 years`,
      bad: heat > 0,
    });
    // Most violations in this file are never marked complied, however old, so old open ones
    // are reported apart from the headline count.
    const older = num(summary.open_older) ?? 0;
    if (older > 0) {
      notes.push({
        label: "Older violations",
        value: `${plural(older, "violation")} cited before ${monthYear(threeYearsAgo)} still marked open; the city rarely closes old records`,
      });
    }
  } else {
    notes.push({
      label: "City records",
      value: "No violations since 2006 are filed under this address. A building with several entrances may be listed under another street number.",
    });
  }

  const complaintCount = complaints
    .filter((row) => sameStreet(address, street(row.street_direction, row.street_name, row.street_type)))
    .reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
  // Only judged when the size of the building is known: a dozen complaints is a lot for a
  // three-flat and very few for a tower.
  const complaintLimit = units !== null ? Math.max(3, units * 0.15) : floors !== null && floors <= 4 ? 3 : null;
  notes.push({
    label: "Complaints to 311",
    value: complaintCount === 0 ? "No building complaints in 3 years" : `${plural(complaintCount, "building complaint")} in 3 years`,
    bad: complaintLimit !== null && complaintCount > complaintLimit,
  });

  // Measured in December 2026: the typical Chicago home had 3 rat complaints within 100 m
  // in a year, and one home in ten had 11 or more.
  const ratCount = num(rats[0]?.count) ?? 0;
  notes.push({
    label: "Rats",
    value:
      ratCount === 0
        ? `No rat complaints within ${RAT_RADIUS_M} m in the last 12 months`
        : `${plural(ratCount, "rat complaint")} within ${RAT_RADIUS_M} m in the last 12 months`,
    bad: ratCount >= 10,
  });

  return {
    yearBuilt,
    floors,
    units,
    // Chicago does not publish who owns a building.
    owner: null,
    openIssues: summary ? (num(summary.open_recent) ?? 0) : 0,
    // The city does not grade violations by severity, so there is no serious subset to report.
    seriousIssues: null,
    issueLabel,
    notes,
    sources,
  };
}

interface Permit {
  permit_status?: string;
  permit_type: string;
  pin_list?: string;
  application_start_date?: string;
  issue_date?: string;
  street_number?: string;
  street_direction?: string;
  street_name?: string;
  work_description?: string;
  residential_unit_change?: string;
  reported_cost?: string;
  latitude?: string;
  longitude?: string;
}

const NEW_BUILDING_MIN_COST = 250_000;
const ADDITION_MIN_COST = 500_000;

const NUMBER_WORDS: Record<string, number> = {
  ONE: 1, SINGLE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6,
  SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10, ELEVEN: 11, TWELVE: 12,
};
const COUNT = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).join("|")})`;
// "33-STORY", "2 STORY", "ONE (1) STORY", "(2) STORY". The first group is set when the building described already exists.
const STORIES = new RegExp(`(EXISTING\\s+(?:AN?\\s+)?)?\\b${COUNT}\\)?,?(?:\\s*\\(\\d+\\))?[\\s-]*STOR(?:Y|IES)\\b`, "g");
const ADDITION_STORIES = new RegExp(`\\b${COUNT}\\)?,?(?:\\s*\\(\\d+\\))?[\\s-]*STORY(?:\\s+[A-Z/&-]+){0,3}\\s+ADDITION`);
// "383 DWELLING UNIT", "80 UNITS", "3DU", "2 D.U.", "12 UNIT".
const UNITS =
  /(EXISTING\s+)?\b(\d{1,4})\s*-?\s*(?:(?:AFFORDABLE|RESIDENTIAL|SENIOR)\s+)?(?:DWELLING\s+UNITS?|D\.?\s?U\.?S?\b|UNITS?\b|APARTMENTS\b)/g;

// Work the city files as new construction, or that cites an addition, without being either:
// revisions to an earlier permit, tents and stages for events, and the first fit-out of a
// shop or office inside a building that is already up.
const NOT_A_PROJECT = new RegExp(
  "REVISION TO|ERECTION STARTS|\\bTENTS?\\b|\\bSTAGE\\b|" +
    "\\b(?:INI?TIAL|FIRST[\\s-]TIME|TENANT|INTERIOR|UNIT)\\s+(?:(?:INTERIOR|TENANT)\\s+){0,2}BUILD[\\s-]?OUT\\s+(?:OF|FOR|TO|ON|OCCUPYING)\\b",
);
// A permit that gives neither stories nor homes is only kept when it names building work.
const BUILDING_WORK = /\b(?:BUILDING|FOUNDATIONS?|CAISSONS?|PILES|SUPER-?STRUCTURE|ERECT)\b/;

const toCount = (text: string) => NUMBER_WORDS[text] ?? Number(text);

/**
 * The permit file has no column for stories and often none for homes, so both are read from
 * the free-text description when it states them plainly. Null when it does not.
 */
function describeWork(permit: Permit, isAddition: boolean): { stories: number | null; units: number | null } {
  const text = (permit.work_description ?? "").toUpperCase();
  let stories: number | null = null;
  if (isAddition) {
    const match = text.match(ADDITION_STORIES);
    if (match) stories = toCount(match[1]);
  } else {
    for (const match of text.matchAll(STORIES)) {
      if (!match[1]) stories = Math.max(stories ?? 0, toCount(match[2]));
    }
  }
  let units = num(permit.residential_unit_change);
  if ((units === null || units <= 0) && !isAddition) {
    units = null;
    for (const match of text.matchAll(UNITS)) {
      if (!match[1]) {
        units = Number(match[2]);
        break;
      }
    }
  }
  return {
    stories: stories !== null && stories > 0 && stories <= 150 ? stories : null,
    units: units !== null && units > 0 ? units : null,
  };
}

async function construction(geo: Geo): Promise<ConstructionStats> {
  const since = daysAgo(365 * 3);
  // "New construction" is the city's own permit type. Additions are renovation permits whose
  // description mentions one; the word is checked again below because "ADDITIONAL" matches here.
  const rows = await soda<Permit>(HOST, "ydr8-5enu", {
    select:
      "permit_status, permit_type, pin_list, application_start_date, issue_date, street_number, street_direction, street_name, work_description, residential_unit_change, reported_cost, latitude, longitude",
    where: [
      `within_circle(location, ${geo.lat}, ${geo.lng}, ${CONSTRUCTION_RADIUS_M})`,
      `issue_date >= '${floatingIso(since)}'`,
      "(permit_type = 'PERMIT - NEW CONSTRUCTION' OR (permit_type = 'PERMIT - RENOVATION/ALTERATION' AND upper(work_description) like '%ADDITION%'))",
    ].join(" AND "),
    order: "issue_date DESC",
    limit: 1000,
  });

  // A large building is permitted in phases (caissons, foundation, full building), each its own
  // permit, sometimes under a neighbouring address. Permits are one project when they share an
  // address or a property index number (PIN). The newest permit gives the address and status.
  type Draft = Project & { isAddition: boolean };
  const drafts: Draft[] = [];
  const byKey = new Map<string, Draft>();
  for (const row of rows) {
    const lat = num(row.latitude);
    const lng = num(row.longitude);
    if (lat === null || lng === null) continue;
    const distance = distanceM(geo.lat, geo.lng, lat, lng);
    if (distance > CONSTRUCTION_RADIUS_M) continue;
    if (row.permit_status === "CANCELLED") continue;

    const text = (row.work_description ?? "").toUpperCase();
    if (NOT_A_PROJECT.test(text)) continue;
    const isAddition = row.permit_type !== "PERMIT - NEW CONSTRUCTION";
    const cost = num(row.reported_cost) ?? 0;
    const { stories, units } = describeWork(row, isAddition);
    if (isAddition) {
      if (!/\bADDITIONS?\b/.test(text) || cost < ADDITION_MIN_COST) continue;
    } else {
      // Garages, porches and fences are also "new construction". Keep what adds homes or costs
      // enough to be a building, and drop work that only describes a building already there.
      if (units === null && cost < NEW_BUILDING_MIN_COST) continue;
      if (units === null && stories === null && (text.includes("EXISTING") || !BUILDING_WORK.test(text))) continue;
    }

    const address = titleCase([row.street_number, row.street_direction, row.street_name].filter(Boolean).join(" "));
    const filed = (row.application_start_date ?? row.issue_date)?.slice(0, 10) ?? null;
    const pins = (row.pin_list ?? "")
      .split("|")
      .map((pin) => pin.trim())
      .filter((pin) => /^\d{10,14}$/.test(pin) && !/^0+$/.test(pin));
    const keys = [address, ...pins].filter(Boolean);
    const existing = keys.map((key) => byKey.get(key)).find((draft) => draft !== undefined);
    if (existing) {
      for (const key of keys) if (!byKey.has(key)) byKey.set(key, existing);
      existing.stories = Math.max(existing.stories ?? 0, stories ?? 0) || null;
      existing.units = Math.max(existing.units ?? 0, units ?? 0) || null;
      if (filed && (!existing.filed || filed < existing.filed)) existing.filed = filed;
      existing.isAddition = existing.isAddition && isAddition;
      continue;
    }
    const draft: Draft = {
      label: "",
      address: address || null,
      lat,
      lng,
      stories,
      units,
      filed,
      status: row.permit_status ? titleCase(row.permit_status) : null,
      distanceM: Math.round(distance),
      isAddition,
    };
    drafts.push(draft);
    for (const key of keys) byKey.set(key, draft);
  }

  const projects = drafts
    .map(({ isAddition, ...project }): Project => {
      // A renovation permit that mentions an addition is often mostly a conversion or a refit,
      // so it is only called an addition when the description gives the addition's height.
      const parts = isAddition
        ? [project.stories ? `${project.stories}-story addition` : "Major addition or alteration"]
        : [project.stories ? `New ${project.stories}-story building` : "New building"];
      if (project.units) parts.push(plural(project.units, isAddition ? "added home" : "home"));
      return { ...project, label: parts.join(", ") };
    })
    .sort((a, b) => a.distanceM - b.distanceM);

  return {
    radiusM: CONSTRUCTION_RADIUS_M,
    sinceLabel: `permitted since ${monthYear(since)}`,
    projects,
    source: {
      name: "Chicago building permits",
      url: "https://data.cityofchicago.org/Buildings/Building-Permits/ydr8-5enu",
    },
  };
}

export const chicago: CityAdapter = { id: "chicago", crime, noise, building, construction };
