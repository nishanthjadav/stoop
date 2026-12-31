// Restaurant health-inspection results near an address, from each city's open data (free, no key).
// Stoop counts places to eat from OpenStreetMap, which says nothing about how they are run; these
// records are the free stand-in for ratings.
//
//   New York       data.cityofnewyork.us  43nn-pn8j  DOHMH New York City Restaurant Inspection Results
//   Chicago        data.cityofchicago.org 4ijn-s7e5  Food Inspections
//   San Francisco  data.sf.gov            tvy3-wexg  Health Inspection Scores (2024-Present)
//   Boston         data.boston.gov        4582bec6-2b4f-4f9e-bc55-cbaa73117f4c  Food Establishment Inspections
//   Pittsburgh     data.wprdc.org         1c9cf8d8-f3db-4364-b925-d7078c2fb02f  Food Facility/Restaurant Inspections, August 2025 onward
//                                         4ea730d8-2bf9-4783-b0a5-b41ed687097e  Food Facility/Restaurant Inspections (2014-2025)
//                                         112a3821-334d-4f3f-ab40-4de1220b1a0a  Geocoded Food Facilities (as of 2025)
//   Philadelphia   nothing. The Health Department shows inspection reports on a search site only
//                  and OpenDataPhilly lists no table of them, so this returns null there.
//
// Every city grades differently, so there is no common score. Each restaurant is counted once, by
// the result of its latest inspection in about the last two years, and that result is sorted into
// "top", "poor", or neither:
//
//   New York       Letter grades. Top is an A. Poor is a C. A B, "Z" (grade pending: the restaurant
//                  scored in the B or C range and is contesting it), and "P" (pending after a
//                  closure) are neither. Inspections that end without a grade card are ignored, so
//                  "latest" means the latest grade card. Closed restaurants are not in the file.
//   Chicago        Top is "Pass". Poor is "Fail". "Pass w/ Conditions" (serious violations found and
//                  fixed during the visit) is neither. A restaurant whose latest result is
//                  "Out of Business" is left out. "No Entry" and "Not Ready" visits are ignored.
//                  Only the facility type "Restaurant" is counted (schools, groceries, and daycares
//                  are in the same file). A failed restaurant is usually re-inspected within days,
//                  so few are "poor" on any one day.
//   San Francisco  Placards. Top is "Pass" (green). Poor is "Closure" (red). "Conditional Pass"
//                  (yellow) is neither. Visits with no rating are ignored. The file also covers
//                  markets, tobacco sellers, laundries, and massage parlours, so only permits for
//                  restaurants, take-outs, fast food, and bars are counted. About 97 in 100 pass.
//   Boston         Top is "HE_Pass". Poor is any failing result: "HE_Fail", "HE_FailExt" (failed,
//                  more time given), "HE_FAILNOR", "HE_Hearing" (sent to a hearing), "HE_TSOP"
//                  (permit suspended), "HE_VolClos" (closed voluntarily), and "HE_Closure".
//                  "HE_Filed" (minor violations left on file with no re-inspection) is neither.
//                  Only active licences to serve food ("FS" and "FT") are counted, not shops.
//   Pittsburgh     Placards, for all of Allegheny County. Top is "Inspected & Permitted" (green).
//                  Poor is a consumer alert or an order to close. "Follow Up Required" and
//                  "Permit Denied" are neither. Closures for unpaid fees or a locked door are
//                  ignored. Only the county's four restaurant categories are counted. About 98 in
//                  100 are permitted, so this says little beyond flagging the rare alert.
//
// Limits worth knowing:
//   - A failed restaurant that passed its re-inspection counts as a pass. This is a picture of how
//     the street stands now, not of its history.
//   - Pittsburgh's inspections stopped being published with a location in August 2025. Newer ones
//     are placed by matching their street address to the county's 2025 list of geocoded
//     facilities, which finds about 95 in 100. The newer table also has no facility number, so a
//     restaurant is followed across both tables by its opening date, house number, and ZIP code.
//     Restaurants the county has not yet given a category (about 15 in 100 newer rows) are missed.
//     The newer table was last loaded in July 2026 when this was written, so the two years end at
//     its newest record, not today.
//   - San Francisco's file has a few inspections dated in the future, so every query stops at today.
//
// Socrata cannot return "the latest row per group", so every query here (CKAN's too, to keep one
// method) takes max(date || '|' || result) for each restaurant: the dates are written year first,
// so the largest string belongs to the newest inspection and the result is read off its end.

import type { CityId, Source } from "../types";
import { boxAround, daysAgo, distanceM, floatingIso, periodLabel } from "../util";
import { getJson, HOURS, memo, soda, sqlString, UpstreamError } from "./http";

/** About a five-minute walk. */
const RADIUS_M = 400;
const PERIOD_DAYS = 730;

export interface FoodInspections {
  radiusM: number;
  /** Restaurants within the radius with an inspection result in the period. */
  inspected: number;
  /** Of those, how many have the best result on their latest inspection (an A grade, or a clean pass). */
  top: number;
  /** How many failed or got the lowest grade on their latest inspection. */
  poor: number;
  /**
   * The same top share for the whole city over the same period, 0 to 1, when it can be had in
   * one cheap query. For Pittsburgh it covers Allegheny County, which is what the file holds.
   */
  cityTopShare: number | null;
  /** What "top" means here, e.g. "an A grade" or "passed without conditions". Reads after "have". */
  topLabel: string;
  /** What "poor" means here, e.g. "a C grade" or "failed". Reads after "have". */
  poorLabel: string;
  /** The period counted, e.g. "December 2024 to December 2026". */
  periodLabel: string;
  source: Source;
}

/** How one city's results are sorted. See the table at the top of this file. */
interface Grading {
  top: string;
  poor: string[];
  /** A result that means the restaurant has shut. A restaurant whose latest result is this is left out. */
  shut?: string;
  topLabel: string;
  poorLabel: string;
  source: Source;
}

interface Period {
  start: Date;
  end: Date;
}

/** What a city's reader returns: the latest result of each restaurant in the circle, and the city's top share. */
interface Reading {
  latest: string[];
  cityTopShare: number | null;
  period: Period;
}

/** `2026-03-05` */
const isoDay = (date: Date) => floatingIso(date).slice(0, 10);

/** The two years ending on `end`, or today when it is not given. Starts at midnight so a day's reports ask the same question. */
function twoYearsTo(end: Date = new Date(`${isoDay(new Date())}T00:00:00Z`)): Period {
  return { start: daysAgo(PERIOD_DAYS, end), end };
}

/** "Pass" from "2026-05-06T00:00:00.000|Pass". */
const resultOf = (latest: string) => latest.slice(latest.lastIndexOf("|") + 1);

const share = (top: unknown, inspected: unknown) => (Number(inspected) > 0 ? Number(top) / Number(inspected) : null);

// --- Socrata: New York, Chicago, and San Francisco ---

/** Where a Socrata city keeps its inspections. */
interface SocrataTable {
  host: string;
  dataset: string;
  /** The columns that identify one restaurant. */
  restaurant: string;
  /** The date a result was given, and the result. */
  date: string;
  result: string;
  /** The point column, which Socrata indexes for `within_circle`. */
  point: string;
  /** Limits the rows to restaurants and to results that count. */
  where: string;
}

/** Run a full SoQL statement, which `soda` cannot: the city-wide share needs a second step after "|>". */
function soql<T>(host: string, dataset: string, query: string): Promise<T[]> {
  const headers: Record<string, string> = {};
  if (process.env.SOCRATA_APP_TOKEN) headers["X-App-Token"] = process.env.SOCRATA_APP_TOKEN;
  return getJson<T[]>(`https://${host}/resource/${dataset}.json?$query=${encodeURIComponent(query)}`, { headers });
}

async function readSocrata(table: SocrataTable, grading: Grading, lat: number, lng: number): Promise<Reading> {
  const period = twoYearsTo();
  const counted = `${table.where} AND ${table.date} between '${floatingIso(period.start)}' and '${isoDay(period.end)}T23:59:59'`;
  const latest = `max(${table.date}::text || '|' || ${table.result}) as latest`;
  const open = grading.shut ? ` where latest not like '%|${sqlString(grading.shut)}'` : "";

  const [rows, [city]] = await Promise.all([
    soda<{ latest: string }>(table.host, table.dataset, {
      select: `${table.restaurant}, ${latest}`,
      where: `within_circle(${table.point}, ${lat}, ${lng}, ${RADIUS_M}) AND ${counted}`,
      group: table.restaurant,
      limit: 5000,
    }),
    // The city-wide share is the same for every address, so it is fetched once and reused.
    memo(`food:${table.dataset}:${isoDay(period.start)}`, 12 * HOURS, () =>
      soql<{ inspected: string; top: string }>(
        table.host,
        table.dataset,
        `select ${table.restaurant}, ${latest} where ${counted} group by ${table.restaurant} ` +
          `|> select count(*) as inspected, sum(case(latest like '%|${sqlString(grading.top)}', 1, true, 0)) as top${open}`,
      ),
    ),
  ]);
  return {
    latest: rows.map((row) => resultOf(row.latest)),
    cityTopShare: share(city?.top, city?.inspected),
    period,
  };
}

const NYC_TABLE: SocrataTable = {
  host: "data.cityofnewyork.us",
  dataset: "43nn-pn8j",
  restaurant: "camis",
  date: "grade_date",
  result: "grade",
  point: "location",
  where: "grade in ('A', 'B', 'C', 'Z', 'P')",
};
const NYC: Grading = {
  top: "A",
  poor: ["C"],
  topLabel: "an A grade",
  poorLabel: "a C grade",
  source: {
    name: "NYC Health Department restaurant inspections",
    url: "https://data.cityofnewyork.us/Health/DOHMH-New-York-City-Restaurant-Inspection-Results/43nn-pn8j",
  },
};

const CHICAGO_TABLE: SocrataTable = {
  host: "data.cityofchicago.org",
  dataset: "4ijn-s7e5",
  // A few rows carry licence number 0, so the address keeps those restaurants apart.
  restaurant: "license_, address",
  date: "inspection_date",
  result: "results",
  point: "location",
  where: "facility_type = 'Restaurant' AND results in ('Pass', 'Pass w/ Conditions', 'Fail', 'Out of Business')",
};
const CHICAGO: Grading = {
  top: "Pass",
  poor: ["Fail"],
  shut: "Out of Business",
  topLabel: "passed without conditions",
  poorLabel: "failed",
  source: {
    name: "Chicago Department of Public Health food inspections",
    url: "https://data.cityofchicago.org/Health-Human-Services/Food-Inspections/4ijn-s7e5",
  },
};

const SF_TABLE: SocrataTable = {
  host: "data.sf.gov",
  dataset: "tvy3-wexg",
  restaurant: "permit_number",
  date: "inspection_date",
  result: "facility_rating_status",
  point: "point",
  where:
    "facility_rating_status is not null AND (permit_type like '%RESTAURANT%' OR permit_type like '%TAKE-OUTS%' " +
    "OR permit_type like '%FAST FOOD%' OR permit_type like '%BARS/TAVERNS%')",
};
const SF: Grading = {
  top: "Pass",
  poor: ["Closure"],
  topLabel: "passed without conditions",
  poorLabel: "been ordered to close",
  source: {
    name: "San Francisco Department of Public Health inspections",
    url: "https://data.sf.gov/Health-and-Social-Services/Health-Inspection-Scores-2024-Present-/tvy3-wexg",
  },
};

// --- CKAN: Boston and Pittsburgh ---
// CKAN's SQL has no spatial functions, so each search is a latitude and longitude box and the
// true distance is measured here.

interface SqlResponse<T> {
  success: boolean;
  result?: { records: T[] };
}

/**
 * Run one SQL statement against a CKAN datastore. Table names are resource ids in double quotes.
 * The statement is posted, not put in the address: data.wprdc.org answers 403 to an address
 * longer than about 2,100 characters, and the Pittsburgh query is longer than that.
 */
async function ckanSql<T>(host: string, query: string): Promise<T[]> {
  const data = await getJson<SqlResponse<T>>(`https://${host}/api/3/action/datastore_search_sql`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sql: query }),
  });
  if (!data.success || !data.result) throw new UpstreamError(`${host} rejected a query`);
  return data.result.records;
}

type Box = ReturnType<typeof boxAround>;

/** The latest result of each row that lies inside the circle, not just inside the box around it. */
function withinRadius(rows: { latest: string; lat: number | null; lng: number | null }[], lat: number, lng: number) {
  return rows
    .filter((row) => row.lat !== null && row.lng !== null && distanceM(lat, lng, row.lat, row.lng) <= RADIUS_M)
    .map((row) => resultOf(row.latest));
}

const BOSTON_HOST = "data.boston.gov";
const BOSTON_INSPECTIONS = '"4582bec6-2b4f-4f9e-bc55-cbaa73117f4c"';
/** Minor violations left on file with no re-inspection: counted, but neither top nor poor. */
const BOSTON_FILED = "HE_Filed";
const BOSTON_SHUT = "HE_OutBus";
const BOSTON: Grading = {
  top: "HE_Pass",
  poor: ["HE_Fail", "HE_FailExt", "HE_FAILNOR", "HE_Hearing", "HE_TSOP", "HE_VolClos", "HE_Closure"],
  shut: BOSTON_SHUT,
  topLabel: "passed",
  poorLabel: "failed",
  source: {
    name: "Boston Inspectional Services food inspections",
    url: "https://data.boston.gov/dataset/food-establishment-inspections",
  },
};
// The table has one row per violation and stores everything as text. `location` reads
// "(42.359259, -71.058900)"; about 1 row in 20 has none and cannot be placed.
const bostonCoordinate = (part: 1 | 2) =>
  `CASE WHEN location ~ '^[(]-?[0-9.]+, -?[0-9.]+[)]$' THEN split_part(btrim(location, '()'), ', ', ${part})::float END`;

async function readBoston(lat: number, lng: number): Promise<Reading> {
  const period = twoYearsTo();
  const box = boxAround(lat, lng, RADIUS_M);
  const results = [BOSTON.top, ...BOSTON.poor, BOSTON_FILED, BOSTON_SHUT].map((r) => `'${sqlString(r)}'`).join(", ");
  // Dates read "2026-03-20 14:54:25+00", so they are compared as text.
  const counted =
    `licstatus = 'Active' AND licensecat IN ('FS', 'FT') AND result IN (${results}) ` +
    `AND resultdttm >= '${isoDay(period.start)}' AND resultdttm < '${isoDay(daysAgo(-1, period.end))}'`;
  const latest = "max(resultdttm || '|' || result) AS latest";
  const open = `latest NOT LIKE '%|${sqlString(BOSTON_SHUT)}'`;

  const [rows, [city]] = await Promise.all([
    ckanSql<{ latest: string; lat: number | null; lng: number | null }>(
      BOSTON_HOST,
      `SELECT licenseno, ${latest}, max(${bostonCoordinate(1)}) AS lat, max(${bostonCoordinate(2)}) AS lng ` +
        `FROM ${BOSTON_INSPECTIONS} WHERE ${counted} ` +
        `AND ${bostonCoordinate(1)} BETWEEN ${box.south} AND ${box.north} ` +
        `AND ${bostonCoordinate(2)} BETWEEN ${box.west} AND ${box.east} GROUP BY licenseno`,
    ),
    memo(`food:boston:${isoDay(period.start)}`, 12 * HOURS, () =>
      ckanSql<{ inspected: number; top: number }>(
        BOSTON_HOST,
        `SELECT count(*) AS inspected, count(CASE WHEN latest LIKE '%|${sqlString(BOSTON.top)}' THEN 1 END) AS top ` +
          `FROM (SELECT licenseno, ${latest} FROM ${BOSTON_INSPECTIONS} WHERE ${counted} GROUP BY licenseno) AS t ` +
          `WHERE ${open}`,
      ),
    ),
  ]);
  return { latest: withinRadius(rows, lat, lng), cityTopShare: share(city?.top, city?.inspected), period };
}

const PITTSBURGH_HOST = "data.wprdc.org";
const PITTSBURGH_INSPECTIONS = '"1c9cf8d8-f3db-4364-b925-d7078c2fb02f"';
const PITTSBURGH_INSPECTIONS_TO_2025 = '"4ea730d8-2bf9-4783-b0a5-b41ed687097e"';
const PITTSBURGH_FACILITIES = '"112a3821-334d-4f3f-ab40-4de1220b1a0a"';
// The two inspection tables spell the same placards differently, so both spellings are listed.
const PITTSBURGH: Grading = {
  top: "Inspected & Permitted",
  poor: ["Consumer Alert", "Ordered to Close", "Ordered To Close", "Imminent Hazzard - Closure", "Closure/Imminent Hazard"],
  topLabel: "the green “Inspected and Permitted” placard",
  poorLabel: "a consumer alert or an order to close",
  source: {
    name: "Allegheny County Health Department food inspections",
    url: "https://data.wprdc.org/dataset/allegheny-county-restaurant-food-facility-inspection-violations",
  },
};
/** Placards that say nothing about the food: no placard, unpaid fees, or nobody there to let the inspector in. */
const PITTSBURGH_IGNORED = "'Not Selected', 'Closure/Unpaid Fees', 'Closure/No Entry', 'No Entry - Closure'";
/** Restaurants with and without liquor, chain and independent. */
const PITTSBURGH_RESTAURANTS = ["201", "202", "211", "212"];

/**
 * Every counted inspection from both county tables as `restaurant`, `result` (date, then placard),
 * `x`, and `y`. With a box, only restaurants inside it; without one, the whole county, with no
 * coordinates.
 */
function pittsburghInspections(period: Period, box?: Box): string {
  const dated = (table: string) =>
    `${table}.inspect_dt BETWEEN '${isoDay(period.start)}' AND '${isoDay(period.end)}' ` +
    `AND ${table}.placard_desc NOT IN (${PITTSBURGH_IGNORED})`;
  const inBox = (table: string) =>
    box ? `${table}.y BETWEEN ${box.south} AND ${box.north} AND ${table}.x BETWEEN ${box.west} AND ${box.east}` : "TRUE";
  // A restaurant keeps its opening date, house number, and ZIP code across both tables.
  const restaurant = (table: string, zip: string) =>
    `coalesce(${table}.bus_st_date::text, '') || '|' || coalesce(${table}.num, '') || '|' || coalesce(${zip}, '')`;
  const result = (table: string) => `${table}.inspect_dt::text || '|' || ${table}.placard_desc`;
  const firstWord = (column: string) => `split_part(lower(btrim(${column})), ' ', 1)`;

  // To July 2025: each inspection names its facility, which the geocoded list places.
  const older =
    `SELECT ${restaurant("o", "o.zip::int::text")} AS restaurant, ${result("o")} AS result, g.x AS x, g.y AS y ` +
    `FROM ${PITTSBURGH_INSPECTIONS_TO_2025} AS o JOIN ${PITTSBURGH_FACILITIES} AS g ON g.id = o.id ` +
    `WHERE g.bus_cl_date IS NULL AND ${inBox("g")} AND ${dated("o")} ` +
    `AND o.category_cd IN (${PITTSBURGH_RESTAURANTS.map((code) => `'${code}'`).join(", ")})`;

  // From August 2025: no facility number and no point, so the street address is looked up in the
  // geocoded list. "PENN AV" there is "Penn Avenue" here, so streets are compared by their first word.
  const addresses =
    `(SELECT f.num, f.zip, ${firstWord("f.street")} AS street, avg(f.x) AS x, avg(f.y) AS y ` +
    `FROM ${PITTSBURGH_FACILITIES} AS f WHERE ${inBox("f")} GROUP BY 1, 2, 3) AS a`;
  const newer =
    `SELECT ${restaurant("n", "n.zip_code")} AS restaurant, ${result("n")} AS result, ` +
    (box
      ? `a.x AS x, a.y AS y FROM ${PITTSBURGH_INSPECTIONS} AS n JOIN ${addresses} ` +
        `ON a.num = n.num AND a.zip = n.zip_code AND a.street = ${firstWord("n.street")} `
      : `NULL::float AS x, NULL::float AS y FROM ${PITTSBURGH_INSPECTIONS} AS n `) +
    `WHERE ${dated("n")} AND coalesce(n.permit_status, '') NOT IN ('Out of Business', 'Inactive') ` +
    `AND (${PITTSBURGH_RESTAURANTS.map((code) => `n.category LIKE '${code}-%'`).join(" OR ")})`;

  return `${older} UNION ALL ${newer}`;
}

async function readPittsburgh(lat: number, lng: number): Promise<Reading> {
  // The newer table lags, so the two years end at its newest record.
  const [newest] = await memo("food:pittsburgh:newest", 12 * HOURS, () =>
    ckanSql<{ newest: string | null }>(
      PITTSBURGH_HOST,
      `SELECT max(inspect_dt) AS newest FROM ${PITTSBURGH_INSPECTIONS} WHERE inspect_dt <= '${isoDay(new Date())}'`,
    ),
  );
  if (!newest?.newest) throw new UpstreamError("data.wprdc.org has no food inspections");
  const period = twoYearsTo(new Date(`${newest.newest.slice(0, 10)}T00:00:00Z`));

  const [rows, [county]] = await Promise.all([
    ckanSql<{ latest: string; lat: number | null; lng: number | null }>(
      PITTSBURGH_HOST,
      `SELECT restaurant, max(result) AS latest, avg(y) AS lat, avg(x) AS lng ` +
        `FROM (${pittsburghInspections(period, boxAround(lat, lng, RADIUS_M))}) AS u GROUP BY restaurant`,
    ),
    memo(`food:pittsburgh:${isoDay(period.start)}`, 12 * HOURS, () =>
      ckanSql<{ inspected: number; top: number }>(
        PITTSBURGH_HOST,
        `SELECT count(*) AS inspected, count(CASE WHEN latest LIKE '%|${sqlString(PITTSBURGH.top)}' THEN 1 END) AS top ` +
          `FROM (SELECT restaurant, max(result) AS latest FROM (${pittsburghInspections(period)}) AS u GROUP BY restaurant) AS t`,
      ),
    ),
  ]);
  return { latest: withinRadius(rows, lat, lng), cityTopShare: share(county?.top, county?.inspected), period };
}

const CITIES: Record<CityId, { grading: Grading; read: (lat: number, lng: number) => Promise<Reading> } | null> = {
  nyc: { grading: NYC, read: (lat, lng) => readSocrata(NYC_TABLE, NYC, lat, lng) },
  chicago: { grading: CHICAGO, read: (lat, lng) => readSocrata(CHICAGO_TABLE, CHICAGO, lat, lng) },
  sf: { grading: SF, read: (lat, lng) => readSocrata(SF_TABLE, SF, lat, lng) },
  boston: { grading: BOSTON, read: readBoston },
  pittsburgh: { grading: PITTSBURGH, read: readPittsburgh },
  philly: null,
};

/**
 * How the restaurants within about 400 m did on their latest health inspection in roughly the
 * last two years. Null for a city that publishes no inspection results (Philadelphia). Throws
 * when a request fails.
 */
export async function foodInspectionsNear(city: CityId, lat: number, lng: number): Promise<FoodInspections | null> {
  const entry = CITIES[city];
  if (!entry) return null;
  const { grading } = entry;
  const reading = await entry.read(lat, lng);
  const results = reading.latest.filter((result) => result !== grading.shut);
  return {
    radiusM: RADIUS_M,
    inspected: results.length,
    top: results.filter((result) => result === grading.top).length,
    poor: results.filter((result) => grading.poor.includes(result)).length,
    cityTopShare: reading.cityTopShare,
    topLabel: grading.topLabel,
    poorLabel: grading.poorLabel,
    periodLabel: periodLabel(reading.period.start, reading.period.end),
    source: grading.source,
  };
}
