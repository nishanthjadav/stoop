// Boston adapter. Boston does not use Socrata: its portal, Analyze Boston (data.boston.gov), is CKAN,
// and every table here is read through CKAN's SQL endpoint, which needs no key.
//
//   b973d8cb-eeb2-4e7e-99da-c92938efc9c0  Crime Incident Reports, 2023 to present    crime, updated daily
//   9d7c2214-4709-478a-a2e8-fb2020a5bb94  311 Service Requests 2025 (old system)     noise complaints
//   1a0b420d-99f1-4887-9851-990b2a5a6e17  311 Service Requests 2026 (old system)     noise complaints
//   6d6cfc99-6f26-4974-bbb3-17b5dbad49a9  Live Street Address Management (SAM)       address to parcel
//   ee73430d-96c0-423e-ad21-c4cfb54c8961  Property Assessment FY2026                 year built, floors, units, owner
//   800a2663-1d6a-46e7-9356-bedb70f5332c  Building and Property Violations           open building code violations
//   dc615ff7-2ff3-416a-922b-f0f334f085d0  RentSmart                                  housing violations and tickets by parcel
//   6ddcd912-32a0-43df-9908-63574f8c7e77  Approved Building Permits                  new buildings and additions
//
// Land parcels are identified by a ten-digit parcel ID. The SAM address table calls it `map_par_id`,
// the assessment `GIS_ID` and RentSmart `parcel`.
//
// Most columns in these tables are stored as text, coordinates and dates included, so numbers are
// cast inside the SQL and dates (always written year first) are compared as text.
// The portal sits behind a firewall that rejects some SQL outright; SUBSTRING(...) is one example.
// Check any new query against the live endpoint before relying on it.

import type {
  BuildingFacts,
  BuildingNote,
  CityAdapter,
  ConstructionStats,
  CrimeStats,
  Geo,
  NoiseStats,
  Project,
} from "../types";
import { HOURS, getJson, memo, sqlString, UpstreamError } from "../sources/http";
import {
  boxAround,
  daysAgo,
  daysBetween,
  distanceM,
  floatingIso,
  monthYear,
  num,
  periodLabel,
  plural,
  titleCase,
} from "../util";

const API = "https://data.boston.gov/api/3/action/datastore_search_sql";
const CRIME = '"b973d8cb-eeb2-4e7e-99da-c92938efc9c0"';
const SAM = '"6d6cfc99-6f26-4974-bbb3-17b5dbad49a9"';
const ASSESSMENT = '"ee73430d-96c0-423e-ad21-c4cfb54c8961"';
const VIOLATIONS = '"800a2663-1d6a-46e7-9356-bedb70f5332c"';
const RENTSMART = '"dc615ff7-2ff3-416a-922b-f0f334f085d0"';
const PERMITS = '"6ddcd912-32a0-43df-9908-63574f8c7e77"';
// The old 311 system, one table per year. It is the only one that ever recorded noise (see `noise`).
const LEGACY_311: Record<number, string> = {
  2025: '"9d7c2214-4709-478a-a2e8-fb2020a5bb94"',
  2026: '"1a0b420d-99f1-4887-9851-990b2a5a6e17"',
};

const CRIME_RADIUS_M = 400;
const NOISE_RADIUS_M = 200;
const CONSTRUCTION_RADIUS_M = 250;
const MATCH_RADIUS_M = 500;

interface SqlResponse<T> {
  success: boolean;
  result?: { records: T[] };
}

/** Run one SQL statement against the Analyze Boston datastore. Table names are resource ids in double quotes. */
async function sql<T = Record<string, string>>(query: string): Promise<T[]> {
  const data = await getJson<SqlResponse<T>>(`${API}?sql=${encodeURIComponent(query)}`, { timeoutMs: 40_000 });
  if (!data.success || !data.result) throw new UpstreamError("data.boston.gov rejected a query");
  return data.result.records;
}

/** A column as a number, or NULL when it does not hold one. A bare cast would fail the whole query on one bad value. */
const asNumber = (column: string) =>
  `CASE WHEN ${column}::text ~ '^-?[0-9]+([.][0-9]+)?$' THEN ${column}::text::float END`;

type Box = ReturnType<typeof boxAround>;

const inBox = (latColumn: string, lngColumn: string, box: Box) =>
  `${asNumber(latColumn)} BETWEEN ${box.south} AND ${box.north} AND ${asNumber(lngColumn)} BETWEEN ${box.west} AND ${box.east}`;

/** `2026-03-05`, the form every date in these tables starts with. */
const isoDay = (date: Date) => floatingIso(date).slice(0, 10);

// Street names are written differently by the geocoder ("City Hall Square" or "City Hall Sq") and
// the city ("City Hall Sq"), so both are reduced to the same abbreviations before comparing.
const STREET_WORDS: Record<string, string> = {
  street: "st", avenue: "ave", av: "ave", road: "rd", place: "pl", drive: "dr", court: "ct",
  terrace: "ter", terr: "ter", square: "sq", boulevard: "blvd", highway: "hwy", parkway: "pkwy",
  pkw: "pkwy", pw: "pkwy", circle: "cir", lane: "ln", wharf: "whf", plaza: "plz", circuit: "cirt",
  green: "grn", alley: "aly", gardens: "gdns", crescent: "cres", extension: "ext", center: "ctr",
  north: "n", south: "s", east: "e", west: "w", saint: "st", mount: "mt",
};
const STREET_SUFFIXES = new Set([
  "st", "ave", "rd", "pl", "dr", "ct", "ter", "sq", "blvd", "hwy", "pkwy", "cir", "ln", "whf",
  "plz", "cirt", "grn", "aly", "gdns", "cres", "ext", "ctr", "way", "park", "row", "mall", "path",
]);

function streetTokens(street: string): string[] {
  return street
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => STREET_WORDS[word] ?? word);
}

/** "boylston st" from "Boylston Street". */
const streetKey = (street: string) => streetTokens(street).join(" ");

/** "boylston" from "Boylston Street": the name without its trailing "St", "Ave" and so on. */
function streetBody(street: string): string {
  const tokens = streetTokens(street);
  if (tokens.length > 1 && STREET_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(" ");
}

/** House number and street from a geocoded label such as "75 Saint Alphonsus St" or "181-183 State St". */
function parseLabel(label: string): { number: number; street: string } | null {
  const match = /^(\d{1,6})(?:[a-z]|\s*-\s*\d+[a-z]?)?\s+(.+)$/i.exec(label.trim());
  return match ? { number: Number(match[1]), street: match[2] } : null;
}

interface SamRow {
  street: string;
  number: string;
  neighborhood: string | null;
  parcel: string;
  lat: string;
  lng: string;
}

// How an address is matched to a parcel: the city's address table (SAM) is searched for points within
// 500 m of the geocoded point that carry the same house number, or a number range that contains it.
// Among those, a row on the same street wins. Failing that, a row whose street differs only in its
// ending ("City Hall Ave" against "City Hall Plz") is accepted when exactly one parcel qualifies.
// The nearest qualifying row is used.
// Where it can miss: labels with no house number, addresses the city files under a different number
// or street (corner buildings, campuses), and lettered numbers such as "25A", which SAM may hold
// only as "25". A miss leaves `ids.parcel` unset and the building topic reports that it found no record.
async function enrich(geo: Geo): Promise<Geo> {
  try {
    const parsed = parseLabel(geo.label);
    if (!parsed) return geo;
    const box = boxAround(geo.lat, geo.lng, MATCH_RADIUS_M);
    const rows = await sql<SamRow>(
      `SELECT DISTINCT full_street_name AS street, street_number AS number, mailing_neighborhood AS neighborhood, ` +
        `map_par_id AS parcel, "POINT_Y" AS lat, "POINT_X" AS lng FROM ${SAM} ` +
        `WHERE ${inBox('"POINT_Y"', '"POINT_X"', box)} AND (street_number = '${parsed.number}' OR (is_range = '1' ` +
        `AND ${asNumber("range_from")} <= ${parsed.number} AND ${asNumber("range_to")} >= ${parsed.number}))`,
    );
    const candidates = rows
      .filter((row) => row.street && /^\d{10}$/.test(row.parcel ?? ""))
      .map((row) => ({ row, distance: distanceM(geo.lat, geo.lng, num(row.lat) ?? 0, num(row.lng) ?? 0) }))
      .filter((candidate) => candidate.distance <= MATCH_RADIUS_M)
      .sort((a, b) => a.distance - b.distance);

    let match = candidates.find((candidate) => streetKey(candidate.row.street) === streetKey(parsed.street));
    if (!match) {
      const body = streetBody(parsed.street);
      const similar = candidates.filter((candidate) => streetBody(candidate.row.street) === body);
      if (new Set(similar.map((candidate) => candidate.row.parcel)).size === 1) match = similar[0];
    }
    if (!match) return geo;

    const ids = { ...geo.ids, parcel: match.row.parcel, address: `${match.row.number} ${match.row.street}` };
    // The mailing neighbourhood is plain "Boston" across downtown, which says nothing.
    const neighborhood =
      match.row.neighborhood && match.row.neighborhood !== "Boston" ? match.row.neighborhood : null;
    return { ...geo, ids, neighborhood: geo.neighborhood ?? neighborhood };
  } catch {
    // The report still works without a parcel; only the building topic needs it.
    return geo;
  }
}

// Boston's incident reports log every police report, not only crimes. These descriptions are left
// out, citywide and nearby alike: medical calls (Sick Assist, Sick/Injured/Medical), Investigate
// Person and Investigate Property, towed vehicles, lost, found and accidentally damaged property,
// lost number plates, traffic accidents (hit-and-runs, filed as "M/V - Leaving Scene", stay in),
// missing persons, service to other agencies, sudden deaths and death investigations, fire
// reports, verbal disputes, landlord-tenant disputes, animal incidents, suicides and attempts,
// hazardous conditions, bicycle injuries with no vehicle, aircraft incidents, truancy and
// runaways, children requiring assistance, and protective custody.
// Warrant arrests, search warrants and recovered stolen vehicles stay in: they are not clearly non-criminal.
const NOT_CRIMES = [
  "SICK%",
  "INVESTIGATE P%",
  "TOWED MOTOR VEHICLE%",
  "PROPERTY - LOST%",
  "PROPERTY - FOUND%",
  "PROPERTY - ACCIDENTAL DAMAGE%",
  "M/V PLATES - LOST%",
  "M/V ACCIDENT%",
  "MISSING PERSON%",
  "SERVICE TO OTHER AGENCY%",
  "SUDDEN DEATH%",
  "DEATH INVESTIGATION%",
  "FIRE REPORT%",
  "VERBAL DISPUTE%",
  "LANDLORD - TENANT%",
  "ANIMAL INCIDENTS%",
  "SUICIDE%",
  "PRISONER - SUICIDE%",
  "DANGEROUS OR HAZARDOUS CONDITION%",
  "INJURY BICYCLE NO M/V INVOLVED%",
  "AIRCRAFT INCIDENTS%",
  "TRUANCY%",
  "CHILD REQUIRING ASSISTANCE%",
  "PROTECTIVE CUSTODY%",
];
const CRIMES_ONLY = NOT_CRIMES.map((pattern) => `"OFFENSE_DESCRIPTION" NOT LIKE '${sqlString(pattern)}'`).join(" AND ");

/** "Motor Vehicle - Leaving Scene - Property Damage" from "M/V - LEAVING SCENE - PROPERTY DAMAGE". */
function offenseLabel(description: string): string {
  return titleCase(description)
    .replace(/^M\/V\b/, "Motor Vehicle")
    .replace(/^Val\b/, "Auto Law");
}

async function crime(geo: Geo, radiusM: number = CRIME_RADIUS_M): Promise<CrimeStats> {
  const source = {
    name: "Boston Police incident reports",
    url: "https://data.boston.gov/dataset/crime-incident-reports-august-2015-to-date-source-new-system",
  };
  // Reports are published daily, but their coordinates arrive later: in December 2026 nothing after
  // 27 October had any. So the period ends on the newest day on which most reports are located,
  // not on the newest report. The row minimum keeps a stray misdated record from setting the date.
  // These two answers and the city-wide total below are the same for every address, so they
  // are fetched once and reused for 12 hours.
  const [[newest], [oldest]] = await memo("boston:crime:bounds", 12 * HOURS, () => Promise.all([
    sql<{ day: string }>(
      `SELECT LEFT("OCCURRED_ON_DATE", 10) AS day FROM ${CRIME} WHERE "OCCURRED_ON_DATE" < '${isoDay(daysAgo(-2))}' ` +
        `GROUP BY 1 HAVING COUNT(*) >= 20 AND COUNT("Lat") * 2 >= COUNT(*) ORDER BY 1 DESC LIMIT 1`,
    ),
    sql<{ oldest: string | null }>(`SELECT MIN("OCCURRED_ON_DATE") AS oldest FROM ${CRIME}`),
  ]));
  if (!newest?.day) throw new UpstreamError("Boston's crime data has no located incidents");

  // Twelve months ending on that day, and the twelve months before them.
  const end = new Date(`${newest.day}T00:00:00Z`);
  const after = daysAgo(-1, end);
  const start = daysAgo(365, after);
  const previousStart = daysAgo(365, start);
  // The table starts in 2023. Only compare with the year before when it holds all of that year.
  const hasPrevious = !!oldest?.oldest && oldest.oldest.slice(0, 10) <= isoDay(previousStart);
  const from = hasPrevious ? previousStart : start;
  const box = boxAround(geo.lat, geo.lng, radiusM);

  // Incidents are placed on street segments, so many share a point. Grouping by point keeps the
  // answer small; the true distance is measured below.
  const [points, city] = await Promise.all([
    sql<{ recent: number; offense: string; lat: string; lng: string; count: number }>(
      `SELECT CASE WHEN "OCCURRED_ON_DATE" >= '${isoDay(start)}' THEN 1 ELSE 0 END AS recent, ` +
        `"OFFENSE_DESCRIPTION" AS offense, "Lat" AS lat, "Long" AS lng, COUNT(*) AS count FROM ${CRIME} ` +
        `WHERE "OCCURRED_ON_DATE" >= '${isoDay(from)}' AND "OCCURRED_ON_DATE" < '${isoDay(after)}' ` +
        `AND ${inBox('"Lat"', '"Long"', box)} AND ${CRIMES_ONLY} GROUP BY 1, 2, 3, 4`,
    ),
    // About one report in twenty never gets coordinates. Those are left out here too, so that the
    // city figure and the nearby figure are drawn from the same reports.
    memo(`boston:crime:city:${isoDay(start)}`, 12 * HOURS, () =>
      sql<{ count: number }>(
        `SELECT COUNT(*) AS count FROM ${CRIME} WHERE "OCCURRED_ON_DATE" >= '${isoDay(start)}' ` +
          `AND "OCCURRED_ON_DATE" < '${isoDay(after)}' AND "Lat" IS NOT NULL AND ${CRIMES_ONLY}`,
      ),
    ),
  ]);

  const byOffense = new Map<string, number>();
  let previous = 0;
  for (const point of points) {
    const lat = num(point.lat);
    const lng = num(point.lng);
    const count = num(point.count) ?? 0;
    if (lat === null || lng === null) continue;
    if (distanceM(geo.lat, geo.lng, lat, lng) > radiusM) continue;
    if (num(point.recent) === 1) byOffense.set(point.offense, (byOffense.get(point.offense) ?? 0) + count);
    else previous += count;
  }
  const categories = [...byOffense.entries()].sort((a, b) => b[1] - a[1]);

  return {
    radiusM: radiusM,
    periodLabel: periodLabel(start, end),
    periodDays: daysBetween(start, after),
    nearby: categories.reduce((sum, [, count]) => sum + count, 0),
    nearbyPrevious: hasPrevious ? previous : null,
    cityTotal: num(city[0]?.count) ?? 0,
    categories: categories.slice(0, 5).map(([offense, count]) => ({ label: offenseLabel(offense), count })),
    source,
  };
}

// Every case type in the old 311 system that is a noise complaint, with the label shown for it.
const NOISE_TYPES: Record<string, string> = {
  "Loud Parties/Music/People": "Loud parties, music, or people",
  "Automotive Noise Disturbance": "Vehicles",
  "Work Hours-Loud Noise Complaints": "Loud work outside permitted hours",
  "Animal Noise Disturbances": "Animals",
  "Dumpster & Loading Noise Disturbances": "Dumpsters and loading",
  "Aircraft Noise Disturbance": "Aircraft",
  "Undefined Noise Disturbance": "General",
};
const IS_NOISE = `type IN (${Object.keys(NOISE_TYPES)
  .map((type) => `'${sqlString(type)}'`)
  .join(", ")})`;

// Noise in Boston's 311 data is real but thin, and it has stopped.
// The old 311 system had the seven noise case types above, about 1,400 complaints a year across the
// city (most Bostonians ring the police about noise, and those calls are not published). The city
// moved to a new 311 system during 2026: the last noise complaint in the old tables is dated
// 24 June 2026, and the new table (254adca6-64ab-4c5c-9fc0-a6da622be185) has no noise topic at all.
// So this counts the twelve months ending on the newest noise complaint and labels the period
// honestly, instead of counting "the last 12 months" and silently covering only half of them.
// Once that period is more than a year old it no longer describes the street, and this returns null.
// If the new system gains a noise topic, move this function to it.
async function noise(geo: Geo): Promise<NoiseStats | null> {
  const latest = await Promise.all(
    Object.values(LEGACY_311).map((table) =>
      sql<{ latest: string | null }>(`SELECT MAX(open_dt::text) AS latest FROM ${table} WHERE ${IS_NOISE}`),
    ),
  );
  const newest = latest
    .map((rows) => rows[0]?.latest ?? "")
    .sort()
    .pop();
  if (!newest) return null;
  const end = new Date(`${newest.slice(0, 10)}T00:00:00Z`);
  if (daysBetween(end, new Date()) > 365) return null;
  const after = daysAgo(-1, end);
  const start = daysAgo(365, after);
  const period = `${IS_NOISE} AND open_dt::text >= '${isoDay(start)}' AND open_dt::text < '${isoDay(after)}'`;
  const box = boxAround(geo.lat, geo.lng, NOISE_RADIUS_M);

  // The period spans two calendar years, and each year is its own table.
  const tables: string[] = [];
  for (let year = start.getUTCFullYear(); year <= end.getUTCFullYear(); year++) {
    if (LEGACY_311[year]) tables.push(LEGACY_311[year]);
  }
  const results = await Promise.all(
    tables.map((table) =>
      Promise.all([
        sql<{ type: string; lat: string | number; lng: string | number }>(
          `SELECT type, latitude AS lat, longitude AS lng FROM ${table} WHERE ${period} AND ${inBox("latitude", "longitude", box)}`,
        ),
        sql<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table} WHERE ${period}`),
      ]),
    ),
  );

  const byType = new Map<string, number>();
  let cityTotal = 0;
  for (const [rows, city] of results) {
    cityTotal += num(city[0]?.count) ?? 0;
    for (const row of rows) {
      const lat = num(row.lat);
      const lng = num(row.lng);
      if (lat === null || lng === null) continue;
      if (distanceM(geo.lat, geo.lng, lat, lng) > NOISE_RADIUS_M) continue;
      byType.set(row.type, (byType.get(row.type) ?? 0) + 1);
    }
  }
  const categories = [...byType.entries()].sort((a, b) => b[1] - a[1]);

  return {
    radiusM: NOISE_RADIUS_M,
    periodLabel: periodLabel(start, end),
    periodDays: daysBetween(start, after),
    nearby: categories.reduce((sum, [, count]) => sum + count, 0),
    cityTotal,
    categories: categories.slice(0, 5).map(([type, count]) => ({ label: NOISE_TYPES[type] ?? type, count })),
    source: { name: "Boston 311 service requests", url: "https://data.boston.gov/dataset/311-service-requests" },
  };
}

interface AssessmentRow {
  LU: string | null;
  BLDG_TYPE: string | null;
  OWN_OCC: string | null;
  OWNER: string | null;
  RES_FLOOR: string | null;
  RES_UNITS: string | null;
  YR_BUILT: string | null;
  YR_REMODEL: string | null;
}

/** [7, 30] from "112 - APT 7-30 UNITS" and [100, null] from "114 - APT 100+ UNITS": all the assessor says about a rental building's size. */
function apartmentRange(buildingType: string | null): [number, number | null] | null {
  const match = /APT (\d+)(?:-(\d+)|\+) UNITS/.exec(buildingType ?? "");
  return match ? [Number(match[1]), match[2] ? Number(match[2]) : null] : null;
}

// Building records hang off the parcel that `enrich` found (see the note there on how an address
// is matched and where it can miss).
//   Assessment: every row whose GIS_ID is the parcel. A condo building has one "condo main" row plus
//     a row per unit; the main row is used. Unit counts exist only for condo buildings and one- to
//     three-family houses. For rental buildings the assessor records a size band, shown as a note.
//   Open issues: Building and Property Violations (Inspectional Services, building code) is the only
//     violations table with an open or closed status. Its rows carry a SAM address id, which is
//     joined to the address table to find every violation on the parcel. Rows with no address id,
//     about 1 in 100, cannot be matched.
//   Notes: RentSmart, the city's five-year roll-up for renters, gives housing (sanitary code)
//     violations and trash tickets by parcel. It has no open or closed status, so these are
//     counts of what was cited, not of what is outstanding.
async function building(geo: Geo): Promise<BuildingFacts> {
  const sources = [
    { name: "Boston property assessment", url: "https://data.boston.gov/dataset/property-assessment" },
    { name: "Boston building and property violations", url: "https://data.boston.gov/dataset/building-and-property-violations1" },
    { name: "Boston RentSmart", url: "https://data.boston.gov/dataset/rentsmart" },
  ];
  const issueLabel = "open building code violations";
  const parcel = geo.ids.parcel;
  if (!parcel || !/^\d{10}$/.test(parcel)) {
    return {
      yearBuilt: null,
      floors: null,
      units: null,
      owner: null,
      openIssues: null,
      seriousIssues: null,
      issueLabel,
      notes: [{ label: "Parcel", value: "This address could not be matched to a city parcel, so building records are missing." }],
      sources,
    };
  }
  const threeYearsAgo = isoDay(daysAgo(365 * 3));

  const [lots, violations, cited] = await Promise.all([
    // Unit-level condo rows sort last so that a large condo building cannot crowd out its main row.
    sql<AssessmentRow>(
      `SELECT "LU", "BLDG_TYPE", "OWN_OCC", "OWNER", "RES_FLOOR", "RES_UNITS", "YR_BUILT", "YR_REMODEL" FROM ${ASSESSMENT} ` +
        `WHERE "GIS_ID" = '${parcel}' ORDER BY CASE WHEN "LU" = 'CM' THEN 0 WHEN "LU" IN ('CD', 'CP', 'CC') THEN 2 ELSE 1 END, "PID" LIMIT 40`,
    ),
    sql<{ status: string; description: string | null }>(
      `SELECT v.status, v.description FROM ${VIOLATIONS} v JOIN ${SAM} s ON s.sam_address_id = v.sam_id ` +
        `WHERE s.map_par_id = '${parcel}' AND (v.status = 'Open' OR v.status_dttm >= '${threeYearsAgo}')`,
    ),
    sql<{ kind: string; description: string | null; count: number }>(
      `SELECT violation_type AS kind, description, COUNT(*) AS count FROM ${RENTSMART} ` +
        `WHERE parcel = '${parcel}' AND date >= '${threeYearsAgo}' GROUP BY 1, 2`,
    ),
  ]);

  const mainLots = lots.filter((row) => !["CD", "CP", "CC"].includes(row.LU ?? ""));
  const lot: AssessmentRow | undefined = mainLots[0] ?? lots[0];
  const use = lot?.LU ?? "";
  const familyHomes: Record<string, number> = { R1: 1, R2: 2, R3: 3 };
  const units = use === "CM" ? num(lot?.RES_UNITS) : (familyHomes[use] ?? null);
  const range = apartmentRange(lot?.BLDG_TYPE ?? null);
  const floors = Math.max(0, ...(mainLots.length ? mainLots : lots).map((row) => num(row.RES_FLOOR) ?? 0));
  const yearBuilt = num(lot?.YR_BUILT);
  const remodeled = num(lot?.YR_REMODEL);

  const open = violations.filter((row) => row.status === "Open");
  // Sections 116, 116.1 and 116.2 of the building code: "Unsafe Structures" and "Unsafe and Dangerous".
  const unsafe = open.filter((row) => /unsafe|dangerous/i.test(row.description ?? "")).length;
  const closed = violations.length - open.length;

  const count = (rows: typeof cited) => rows.reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
  const housingRows = cited.filter((row) => row.kind === "Housing Violations");
  const housing = count(housingRows);
  const pests = count(housingRows.filter((row) => /infestation|pest|extermination|rodent/i.test(row.description ?? "")));
  const heat = count(housingRows.filter((row) => /\bheat|hot water/i.test(row.description ?? "")));
  const tickets = count(cited.filter((row) => row.kind === "Enforcement Violations"));
  // A few citations mean more in a three-decker than in a tower, so scale by the building's size.
  const size = units ?? range?.[0] ?? 1;
  // RentSmart only covers homes, so "none cited" says nothing about an office block or a library.
  const residential = ["R1", "R2", "R3", "R4", "A", "RC", "CM", "CD"].includes(use);

  const notes: BuildingNote[] = [];
  if (unsafe > 0) notes.push({ label: "Unsafe structure", value: plural(unsafe, "open violation"), bad: true });
  if (housing > 0 || residential) {
    notes.push({
      label: "Housing code violations",
      value: housing === 0 ? "None cited in 3 years" : `${plural(housing, "violation")} cited in 3 years`,
      bad: housing > Math.max(4, size * 0.1),
    });
  }
  if (pests > 0) {
    notes.push({ label: "Pests", value: `${plural(pests, "violation")} cited in 3 years`, bad: pests > size * 0.02 });
  }
  if (heat > 0) {
    notes.push({
      label: "Heat and hot water",
      value: `${plural(heat, "violation")} cited in 3 years`,
      bad: heat > size * 0.02,
    });
  }
  if (tickets > 0) {
    notes.push({
      label: "Trash and sanitation tickets",
      value: `${plural(tickets, "ticket")} in 3 years`,
      bad: tickets > Math.max(9, size * 0.2),
    });
  }
  if (closed > 0) {
    notes.push({ label: "Past building violations", value: `${plural(closed, "violation")} closed in 3 years` });
  }
  if (range && units === null) {
    notes.push({
      label: "Size",
      value: range[1] ? `${range[0]} to ${range[1]} apartments` : `${range[0]} or more apartments`,
    });
  }
  // The residential tax exemption is only given on an owner's main home.
  if (["R1", "R2", "R3", "R4"].includes(use) && (lot?.OWN_OCC === "Y" || lot?.OWN_OCC === "N")) {
    notes.push({ label: "Owner lives here", value: lot.OWN_OCC === "Y" ? "Yes, per the city's tax records" : "No" });
  }
  if (remodeled && remodeled > (yearBuilt ?? 0)) notes.push({ label: "Last remodeled", value: String(remodeled) });
  const parsed = parseLabel(geo.label);
  if (geo.ids.address && parsed && streetKey(parsed.street) !== streetKey(geo.ids.address.replace(/^\S+\s+/, ""))) {
    notes.push({ label: "City's address", value: `The city lists this building as ${geo.ids.address}` });
  }

  return {
    yearBuilt: yearBuilt && yearBuilt > 1600 ? yearBuilt : null,
    floors: floors > 0 ? Math.round(floors) : null,
    units: units && units > 0 ? units : null,
    owner: lot?.OWNER ? titleCase(lot.OWNER) : null,
    openIssues: open.length,
    seriousIssues: unsafe,
    issueLabel,
    notes,
    sources,
  };
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const A_NUMBER = `\\b(\\d{1,4}|${Object.keys(NUMBER_WORDS).join("|")})\\)?`;
const STORIES = new RegExp(`${A_NUMBER}[\\s-]*stor(?:y|ies|ey|eys)\\b`, "gi");
const UNITS = new RegExp(
  `${A_NUMBER}[\\s-]*(?:(?:new|residential|dwelling|rental|condo|condominium|apartment|townhouse|housing|affordable|family)[\\s-]*)*` +
    `(?:units?|apartments|apts|condos|condominiums|dwellings|townhouses|townhomes|famil(?:y|ies)|fam)\\b`,
  "gi",
);

// Permits have no fields for height or homes; both appear only in the applicant's free-text
// description ("Erect a new 7-story, 116 unit residential building"). A figure is used only when
// every mention in the text agrees, because descriptions often also describe the building being
// replaced or an earlier version of the plan.
function agreedNumber(text: string, pattern: RegExp, max: number): number | null {
  const found = new Set<number>();
  for (const match of text.matchAll(pattern)) {
    const value = NUMBER_WORDS[match[1].toLowerCase()] ?? Number(match[1]);
    if (value >= 1 && value <= max) found.add(value);
  }
  return found.size === 1 ? [...found][0] : null;
}

interface Permit {
  permitnumber: string;
  worktype: string;
  kind: string;
  comments: string | null;
  declared_valuation: string | null;
  issued_date: string | null;
  status: string | null;
  occupancytype: string | null;
  address: string | null;
  lat: number | string | null;
  lng: number | string | null;
}

// "Major" additions: a long-form (structural) permit with a declared cost of at least this much.
// Most addition permits are sunrooms, dormers and decks, which nobody next door would call construction.
const MAJOR_ADDITION_DOLLARS = 1_000_000;

async function construction(geo: Geo): Promise<ConstructionStats> {
  const since = daysAgo(365 * 3);
  const box = boxAround(geo.lat, geo.lng, CONSTRUCTION_RADIUS_M);
  const rows = await sql<Permit>(
    `SELECT permitnumber, worktype, permittypedescr AS kind, comments, declared_valuation, issued_date, status, ` +
      `occupancytype, address, y_latitude AS lat, x_longitude AS lng FROM ${PERMITS} ` +
      `WHERE issued_date >= '${isoDay(since)}' AND ${inBox("y_latitude", "x_longitude", box)} ` +
      `AND ((worktype = 'ERECT' AND permittypedescr IN ('Erect/New Construction', 'Foundation Permit')) ` +
      `OR (worktype = 'ADDITION' AND permittypedescr = 'Long Form/Alteration Permit')) ` +
      `ORDER BY issued_date DESC LIMIT 500`,
  );

  // A new building can hold a foundation permit and a full permit, and a site can be permitted more
  // than once. Keep one entry per address, led by the full new-building permit when there is one.
  const rank = (row: Permit) => (row.worktype !== "ERECT" ? 2 : row.kind === "Foundation Permit" ? 1 : 0);
  const byAddress = new Map<string, Project>();
  for (const row of [...rows].sort((a, b) => rank(a) - rank(b))) {
    const lat = num(row.lat);
    const lng = num(row.lng);
    if (lat === null || lng === null) continue;
    const distance = distanceM(geo.lat, geo.lng, lat, lng);
    if (distance > CONSTRUCTION_RADIUS_M) continue;
    const isNew = row.worktype === "ERECT";
    const cost = num((row.declared_valuation ?? "").replace(/[$\s]/g, "")) ?? 0;
    if (!isNew && cost < MAJOR_ADDITION_DOLLARS) continue;

    const text = row.comments ?? "";
    const stories = agreedNumber(text, STORIES, 80);
    const units = agreedNumber(text, UNITS, 2000);
    const filed = row.issued_date ? row.issued_date.slice(0, 10) : null;
    const key = row.address ? row.address.toUpperCase().replace(/\s+/g, " ").trim() : row.permitnumber;
    const existing = byAddress.get(key);
    if (existing) {
      // A later permit for the same site: keep the first date and note if any permit is still open.
      if (filed && (!existing.filed || filed < existing.filed)) existing.filed = filed;
      if (row.status === "Open") existing.status = "Permit open";
      continue;
    }
    const type = row.occupancytype === "Comm" ? "commercial building" : row.occupancytype === "Mixed" ? "mixed-use building" : "building";
    const parts = isNew
      ? [stories ? `New ${stories}-story ${type}` : `New ${type}`]
      : [stories ? `${stories}-story addition` : "Major addition"];
    if (units) parts.push(plural(units, "home"));
    byAddress.set(key, {
      label: parts.join(", "),
      address: row.address ? titleCase(row.address) : null,
      lat,
      lng,
      stories,
      units,
      filed,
      status: row.status === "Open" ? "Permit open" : row.status === "Closed" ? "Permit closed" : (row.status ?? null),
      distanceM: Math.round(distance),
    });
  }

  return {
    radiusM: CONSTRUCTION_RADIUS_M,
    sinceLabel: `permitted since ${monthYear(since)}`,
    projects: [...byAddress.values()].sort((a, b) => a.distanceM - b.distanceM),
    source: { name: "Boston approved building permits", url: "https://data.boston.gov/dataset/approved-building-permits" },
  };
}

export const boston: CityAdapter = { id: "boston", enrich, crime, noise, building, construction };
