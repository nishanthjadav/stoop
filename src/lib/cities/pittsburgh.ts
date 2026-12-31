// Pittsburgh adapter. The city and Allegheny County publish through the Western Pennsylvania
// Regional Data Center (data.wprdc.org), which is CKAN, and every table here is read through CKAN's
// SQL endpoint, which needs no key.
//
//   bd41992a-987a-4cca-8798-fbe1cd946b07  Monthly Criminal Activity, 2024 to present        crime, updated monthly
//   5202679a-d243-402e-b82a-63189995a942  Pittsburgh 311 Data                               noise complaints, updated daily
//   65855e14-549e-4992-b5be-d629afc676fa  Allegheny County Property Assessments             address, use, year built, stories
//   3fab7152-3f11-4788-8372-4c33f86ea813  Parcel Centroids with Geographic Identifiers      parcel to point, municipality
//   70c06278-92c5-4040-ab28-17671866f81c  Pittsburgh PLI/DOMI/ES Violations Report          code enforcement cases by parcel
//   0a963f26-eb4b-4325-bbbc-3ddf6a871410  Condemned and Dead-End Properties                 condemned buildings
//   f4d1177a-f597-4c32-8cbf-7885f56253f6  PLI Permits                                       new buildings and additions
//
// Land parcels are identified by the county's sixteen-character parcel ID, such as
// "0025J00102000000": map, block letter, five-digit lot, then six characters that number condo
// units and sub-lots. The assessment calls it `PARID`, the centroid table `PIN`, the violations
// table `parcel_id` and the permits table `parcel_num`. Its first ten characters name the lot.
//
// CKAN's SQL has no spatial functions, so every search is a latitude and longitude box and the
// true distance is measured here.
//
// About half the parcels inside Stoop's bounding box for Pittsburgh are in other municipalities
// (Mount Lebanon, Wilkinsburg, Dormont and more than fifty others), and "Pittsburgh, PA" is their
// postal address too. The city's police, 311, code enforcement and permit tables stop at the city
// line, so `enrich` records when an address is outside it and those topics return null there
// instead of reporting an empty street as a safe one.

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

const API = "https://data.wprdc.org/api/3/action/datastore_search_sql";
const CRIME = '"bd41992a-987a-4cca-8798-fbe1cd946b07"';
const REQUESTS_311 = '"5202679a-d243-402e-b82a-63189995a942"';
const ASSESSMENT = '"65855e14-549e-4992-b5be-d629afc676fa"';
const CENTROIDS = '"3fab7152-3f11-4788-8372-4c33f86ea813"';
const VIOLATIONS = '"70c06278-92c5-4040-ab28-17671866f81c"';
const CONDEMNED = '"0a963f26-eb4b-4325-bbbc-3ddf6a871410"';
const PERMITS = '"f4d1177a-f597-4c32-8cbf-7885f56253f6"';

const CRIME_RADIUS_M = 400;
const CONSTRUCTION_RADIUS_M = 250;
const MATCH_RADIUS_M = 500;
// How far the county's nearest parcels are searched when no parcel carries the house number.
const NEAREST_RADIUS_M = 75;

interface SqlResponse<T> {
  success: boolean;
  result?: { records: T[] };
}

/** Run one SQL statement against the WPRDC datastore. Table names are resource ids in double quotes. */
async function sql<T = Record<string, string>>(query: string): Promise<T[]> {
  const data = await getJson<SqlResponse<T>>(`${API}?sql=${encodeURIComponent(query)}`, { timeoutMs: 15_000 });
  if (!data.success || !data.result) throw new UpstreamError("data.wprdc.org rejected a query");
  return data.result.records;
}

/** A text column as a number, or NULL when it does not hold one. A bare cast would fail the whole query on one bad value. */
const asNumber = (column: string) =>
  `CASE WHEN ${column}::text ~ '^-?[0-9]+([.][0-9]+)?$' THEN ${column}::text::float END`;

type Box = ReturnType<typeof boxAround>;

/** For coordinates stored as text (the police and 311 tables), where a few rows hold "N/A". */
const inBox = (latColumn: string, lngColumn: string, box: Box) =>
  `${asNumber(latColumn)} BETWEEN ${box.south} AND ${box.north} AND ${asNumber(lngColumn)} BETWEEN ${box.west} AND ${box.east}`;

/** For coordinates stored as numbers (parcel centroids and permits). */
const inNumericBox = (latColumn: string, lngColumn: string, box: Box) =>
  `${latColumn} BETWEEN ${box.south} AND ${box.north} AND ${lngColumn} BETWEEN ${box.west} AND ${box.east}`;

/** `2026-03-05`, the form every date in these tables starts with. */
const isoDay = (date: Date) => floatingIso(date).slice(0, 10);

// Street names are written differently by the geocoder ("5th Ave", or "Fifth Avenue" from
// OpenStreetMap) and the county ("5TH AVE"), so both are reduced to the same abbreviations.
const STREET_WORDS: Record<string, string> = {
  street: "st", avenue: "ave", av: "ave", road: "rd", place: "pl", drive: "dr", court: "ct",
  terrace: "ter", terr: "ter", square: "sq", boulevard: "blvd", highway: "hwy", parkway: "pkwy",
  circle: "cir", lane: "ln", plaza: "plz", alley: "aly", extension: "ext", center: "ctr",
  north: "n", south: "s", east: "e", west: "w", saint: "st", mount: "mt",
  first: "1st", second: "2nd", third: "3rd", fourth: "4th", fifth: "5th", sixth: "6th",
  seventh: "7th", eighth: "8th", ninth: "9th", tenth: "10th",
};
const STREET_SUFFIXES = new Set([
  "st", "ave", "rd", "pl", "dr", "ct", "ter", "sq", "blvd", "hwy", "pkwy", "cir", "ln", "plz",
  "aly", "ext", "ctr", "way", "park", "row", "mall", "path",
]);

function streetTokens(street: string): string[] {
  return street
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => STREET_WORDS[word] ?? word);
}

/** "5th ave" from "Fifth Avenue". */
const streetKey = (street: string) => streetTokens(street).join(" ");

/** "market" from "Market Square": the name without its trailing "St", "Ave" and so on. */
function streetBody(street: string): string {
  const tokens = streetTokens(street);
  if (tokens.length > 1 && STREET_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(" ");
}

/** House number and street from a geocoded label such as "320 Fort Duquesne Blvd" or "4415-4417 5th Ave". */
function parseLabel(label: string): { number: number; street: string } | null {
  const match = /^(\d{1,6})(?:[a-z]|\s*-\s*\d+[a-z]?)?(?:\s+1\/2)?\s+(.+)$/i.exec(label.trim());
  return match ? { number: Number(match[1]), street: match[2] } : null;
}

const PARCEL_ID = /^\d{4}[A-Z]\d{5}[0-9A-Z]{6}$/;
const LOT_ID = /^\d{4}[A-Z]\d{5}$/;

/** The ten characters that name the lot: every condo unit and sub-lot on it shares them. */
const lotOf = (parcel: string) => parcel.slice(0, 10);

/** `parcel_id LIKE '0025J00102%' OR ...`: every parcel on the given lots. */
const onLots = (column: string, lots: string[]) =>
  `(${lots.map((lot) => `${column} LIKE '${sqlString(lot)}%'`).join(" OR ")})`;

// Land with no building of its own, and outbuildings. A building that spans several parcels is
// better described by the parcel that holds it than by its car park.
// 100, 300, 400 vacant land; 111 builder's lot; 118 condo common property; 057 condo garage units;
// 099, 499 auxiliary buildings; 456 parking garages and lots.
const SPARE_LAND = new Set(["100", "300", "400", "111", "118", "057", "099", "499", "456"]);

interface ParcelRow {
  parcel: string;
  number: string | null;
  street: string | null;
  use: string | null;
  lat: number | string;
  lng: number | string;
  neighborhood: string | null;
  muni: string | null;
}

const PARCEL_COLUMNS =
  `a."PARID" AS parcel, a."PROPERTYHOUSENUM" AS number, a."PROPERTYADDRESS" AS street, a."USECODE" AS use, ` +
  `c."LAT" AS lat, c."LONG" AS lng, c."CITY_NEIGHBORHOOD" AS neighborhood, c."MUNI_NAME" AS muni`;
const PARCELS = `${ASSESSMENT} a JOIN ${CENTROIDS} c ON c."PIN" = a."PARID"`;

/** The city's planning name for downtown is one nobody says. */
const neighborhoodName = (name: string | null) => (name === "Central Business District" ? "Downtown" : name);

// How an address is matched to a parcel: the county assessment is searched, through the parcel
// centroid table, for parcels within 500 m of the geocoded point that carry the same house number.
// Among those, parcels on the same street win. Failing that, parcels whose street differs only in
// its ending ("Market St" against "Market Sq") are accepted when exactly one street qualifies.
// A building often spans several parcels (a tower and its retail podium, or every unit of a condo),
// so every lot that shares the address is kept in `ids.lots`, and the nearest parcel that is not
// spare land becomes `ids.parcel`.
// When no parcel carries the house number, the county may file the building under a neighbouring
// number. Then the closest number on the same side of the same street is used, if it is within ten
// of the one typed and within 75 m, and `ids.match` records that the match is a near one.
// Where it can miss: labels with no house number, and buildings the county files under another
// street (corner buildings, campuses). A miss leaves `ids.parcel` unset and the building topic
// reports that it found no record.
// The same search also settles whether the address is in the City of Pittsburgh: by the matched
// parcel when there is one, otherwise only when every parcel within 75 m is outside the city.
async function enrich(geo: Geo): Promise<Geo> {
  try {
    const parsed = parseLabel(geo.label);
    const wide = boxAround(geo.lat, geo.lng, MATCH_RADIUS_M);
    const near = boxAround(geo.lat, geo.lng, NEAREST_RADIUS_M);
    const [numbered, around] = await Promise.all([
      parsed
        ? sql<ParcelRow>(
            `SELECT ${PARCEL_COLUMNS} FROM ${PARCELS} WHERE ${inNumericBox('c."LAT"', 'c."LONG"', wide)} ` +
              `AND a."PROPERTYHOUSENUM" = '${parsed.number}' LIMIT 3000`,
          )
        : Promise.resolve([]),
      sql<ParcelRow>(
        `SELECT ${PARCEL_COLUMNS} FROM ${PARCELS} WHERE ${inNumericBox('c."LAT"', 'c."LONG"', near)} LIMIT 3000`,
      ),
    ]);
    const within = (rows: ParcelRow[], radiusM: number) =>
      rows
        .filter((row) => row.street && PARCEL_ID.test(row.parcel ?? ""))
        .map((row) => ({ row, distance: distanceM(geo.lat, geo.lng, num(row.lat) ?? 0, num(row.lng) ?? 0) }))
        .filter((candidate) => candidate.distance <= radiusM)
        // Spare land last, then nearest first.
        .sort(
          (a, b) =>
            Number(SPARE_LAND.has(a.row.use ?? "")) - Number(SPARE_LAND.has(b.row.use ?? "")) || a.distance - b.distance,
        );
    const nearby = within(around, NEAREST_RADIUS_M);

    let matched: typeof nearby = [];
    let nearMatch = false;
    if (parsed) {
      const key = streetKey(parsed.street);
      const candidates = within(numbered, MATCH_RADIUS_M);
      matched = candidates.filter((candidate) => streetKey(candidate.row.street ?? "") === key);
      if (matched.length === 0) {
        const body = streetBody(parsed.street);
        const similar = candidates.filter((candidate) => streetBody(candidate.row.street ?? "") === body);
        if (new Set(similar.map((candidate) => streetKey(candidate.row.street ?? ""))).size === 1) matched = similar;
      }
      if (matched.length === 0) {
        const gap = (row: ParcelRow) => Math.abs((num(row.number) ?? 0) - parsed.number);
        const neighbours = nearby
          .filter((candidate) => streetKey(candidate.row.street ?? "") === key)
          .filter((candidate) => (num(candidate.row.number) ?? 0) > 0 && gap(candidate.row) <= 10)
          .filter((candidate) => gap(candidate.row) % 2 === 0)
          .sort((a, b) => gap(a.row) - gap(b.row));
        const closest = neighbours[0];
        if (closest) {
          matched = neighbours.filter((candidate) => candidate.row.number === closest.row.number);
          nearMatch = true;
        }
      }
    }

    const match = matched[0];
    const place = match
      ? match.row
      : nearby.length > 0 && nearby.every((candidate) => candidate.row.muni !== "PITTSBURGH")
        ? nearby[0].row
        : (nearby.find((candidate) => candidate.row.muni === "PITTSBURGH")?.row ?? null);
    const outside = place && place.muni && place.muni !== "PITTSBURGH" ? titleCase(place.muni) : null;

    const ids = { ...geo.ids };
    if (match) {
      ids.parcel = match.row.parcel;
      ids.lots = [...new Set(matched.map((candidate) => lotOf(candidate.row.parcel)))].slice(0, 6).join(",");
      ids.address = titleCase(`${match.row.number} ${match.row.street}`);
      if (nearMatch) ids.match = "near";
    }
    if (outside) ids.outside = outside;
    const neighborhood = outside ?? neighborhoodName(place?.neighborhood ?? null);
    return { ...geo, ids, neighborhood: geo.neighborhood ?? neighborhood };
  } catch {
    // The report still works without a parcel; only the building topic needs it.
    return geo;
  }
}

// The police table has one row per offense, so a report of a robbery with an assault is two rows.
// Reports are counted, not rows, and each report is filed under the offense with the lowest NIBRS
// code, which is roughly the FBI's order of seriousness: homicide, kidnapping, rape, robbery,
// assault, then arson, burglary, theft and vandalism, then drugs, weapons and the minor offenses.
// Code 999, "Not NIBRS Reportable", is left out, citywide and nearby alike: three quarters of it is
// traffic accidents and traffic citations, and the rest is mostly warrant arrests and ordinance
// tickets. A few hundred rows with no offense code at all are left out too.
// A report whose only offense is one of those is not counted.
const CRIMES_ONLY = `"NIBRS_Offense_Code" <> '999' AND "NIBRS_Offense_Category" IS NOT NULL`;

// The table's own offense names, reworded where they read badly.
const OFFENSE_LABELS: Record<string, string> = {
  "Destruction/Damage/Vandalism of Property": "Vandalism and property damage",
  "All other Offenses": "Other offenses",
  "All Other Larceny": "Other theft",
  "Intimidation": "Threats and intimidation",
  "Drug/Narcotic Violations": "Drug violations",
  "Drug Equipment Violations": "Drug equipment violations",
  "Burglary/Breaking & Entering": "Burglary",
  "Credit Card/ATM Fraud": "Credit card and ATM fraud",
  "False Pretenses/Swindle/Confidence Game": "Fraud and swindles",
  "Theft from Motor Vehicle": "Theft from a vehicle",
  "Theft from Building": "Theft from a building",
  "Theft of Motor Vehicle Parts or Accessories": "Theft of vehicle parts",
  "Trespass of Real Property": "Trespassing",
  "Curfew/Loiting/Vagrancy Violations": "Curfew, loitering, and vagrancy",
  "Liquor Law Violaitons": "Liquor law violations",
  "Family Offenses, Nonviolent": "Nonviolent family offenses",
  "Murder & Nonnegligent Manslaughter": "Murder",
  "Peeping Tom": "Peeping Tom",
};

/** "Kidnapping and abduction" from "Kidnapping/Abduction", for the names with no rewording above. */
const offenseLabel = (type: string) =>
  OFFENSE_LABELS[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replace(/\//g, " and ");

async function crime(geo: Geo, radiusM: number = CRIME_RADIUS_M): Promise<CrimeStats | null> {
  // Pittsburgh police do not patrol the neighbouring municipalities, so the table is empty there.
  if (geo.ids.outside) return null;
  const source = {
    name: "Pittsburgh Police monthly criminal activity",
    url: "https://data.wprdc.org/dataset/monthly-criminal-activity-dashboard",
  };
  // The table is republished about once a month with one more whole month: in December 2026 it
  // ended on 31 October. So the period ends on the newest day in the table, not today.
  // The row minimum keeps a stray misdated record from setting the date.
  // These two answers and the city-wide total below are the same for every address, so they
  // are fetched once and reused for 12 hours.
  const [[newest], [oldest]] = await memo("pittsburgh:crime:bounds", 12 * HOURS, () => Promise.all([
    sql<{ day: string }>(
      `SELECT "ReportedDate" AS day FROM ${CRIME} WHERE "ReportedDate" < '${isoDay(daysAgo(-2))}' ` +
        `GROUP BY 1 HAVING COUNT(*) >= 20 ORDER BY 1 DESC LIMIT 1`,
    ),
    sql<{ oldest: string | null }>(`SELECT MIN("ReportedDate") AS oldest FROM ${CRIME}`),
  ]));
  if (!newest?.day) throw new UpstreamError("Pittsburgh's crime data has no dated incidents");

  // Twelve months ending on that day, and the twelve months before them.
  const end = new Date(`${String(newest.day).slice(0, 10)}T00:00:00Z`);
  const after = daysAgo(-1, end);
  const start = daysAgo(365, after);
  const previousStart = daysAgo(365, start);
  // The table starts in 2024. Only compare with the year before when it holds all of that year.
  const hasPrevious = !!oldest?.oldest && String(oldest.oldest).slice(0, 10) <= isoDay(previousStart);
  const from = hasPrevious ? previousStart : start;
  const box = boxAround(geo.lat, geo.lng, radiusM);

  // Reports are placed on the middle of their block, so many share a point. The inner query
  // reduces each report to one row; grouping those by point keeps the answer small, and the true
  // distance is measured below.
  const [points, city] = await Promise.all([
    sql<{ recent: number; offense: string; lat: string; lng: string; count: number }>(
      `SELECT recent, offense, lat, lng, COUNT(*) AS count FROM (` +
        `SELECT "Report_Number" AS report, CASE WHEN MIN("ReportedDate") >= '${isoDay(start)}' THEN 1 ELSE 0 END AS recent, ` +
        `MIN("NIBRS_Offense_Code" || '|' || "NIBRS_Offense_Type") AS offense, MIN("YCOORD") AS lat, MIN("XCOORD") AS lng ` +
        `FROM ${CRIME} WHERE "ReportedDate" >= '${isoDay(from)}' AND "ReportedDate" < '${isoDay(after)}' ` +
        `AND ${inBox('"YCOORD"', '"XCOORD"', box)} AND ${CRIMES_ONLY} GROUP BY 1) AS reports GROUP BY 1, 2, 3, 4`,
    ),
    // About one row in a hundred has no coordinates. Those are left out here too, so that the
    // city figure and the nearby figure are drawn from the same reports.
    memo(`pittsburgh:crime:city:${isoDay(start)}`, 12 * HOURS, () =>
      sql<{ count: number }>(
        `SELECT COUNT(DISTINCT "Report_Number") AS count FROM ${CRIME} WHERE "ReportedDate" >= '${isoDay(start)}' ` +
          `AND "ReportedDate" < '${isoDay(after)}' AND ${asNumber('"YCOORD"')} IS NOT NULL ` +
          `AND ${asNumber('"XCOORD"')} IS NOT NULL AND ${CRIMES_ONLY}`,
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
    // "13B|Simple Assault": the code was only there to pick the report's leading offense.
    const offense = point.offense.slice(point.offense.indexOf("|") + 1);
    if (num(point.recent) === 1) byOffense.set(offense, (byOffense.get(offense) ?? 0) + count);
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

// The two 311 subjects that are noise complaints, with the label shown for each.
const NOISE_SUBJECTS: Record<string, string> = {
  NOISE: "Excessive noise and disturbances",
  BRKNGDOG: "Barking dogs",
};
const IS_NOISE = `subject_code IN (${Object.keys(NOISE_SUBJECTS)
  .map((code) => `'${sqlString(code)}'`)
  .join(", ")})`;

// Noise in Pittsburgh's 311 data cannot be placed on a block, and there is little of it.
// The city hides where a noise complaint came from: the record has no street, its `geo_accuracy`
// is "APPROXIMATE", and its coordinates are rounded to a hundredth of a degree, which is a grid of
// squares about 1,100 m tall and 850 m wide. (Checked in December 2026 against exactly placed
// requests in the same census tracts: the coordinates are rounded to the nearest hundredth, not cut off.)
// So the most this can say is how many complaints were made in the grid square the address is in.
// `radiusM` is the radius of a circle with that square's area, about 550 m, so that the count is
// compared with the right number of residents; the square is not centred on the address.
// There are about 1,500 complaints a year across the city, one or two for an area the size of the
// 200 m circle other cities use, because most people ring the police about noise and those calls
// are not published. A count here describes a neighbourhood, not a street.
async function noise(geo: Geo): Promise<NoiseStats | null> {
  // Pittsburgh's 311 does not serve the neighbouring municipalities.
  if (geo.ids.outside) return null;
  const now = new Date();
  const start = daysAgo(365, now);
  const squareLat = Math.round(geo.lat * 100) / 100;
  const squareLng = Math.round(geo.lng * 100) / 100;
  const square: Box = { south: squareLat - 0.001, north: squareLat + 0.001, west: squareLng - 0.001, east: squareLng + 0.001 };
  const squareSqM =
    distanceM(squareLat, squareLng, squareLat + 0.01, squareLng) * distanceM(squareLat, squareLng, squareLat, squareLng + 0.01);

  const rows = await sql<{ code: string; here: number; count: number }>(
    `SELECT subject_code AS code, CASE WHEN ${inBox("latitude", "longitude", square)} THEN 1 ELSE 0 END AS here, ` +
      `COUNT(*) AS count FROM ${REQUESTS_311} WHERE ${IS_NOISE} AND created_date_et >= '${isoDay(start)}' GROUP BY 1, 2`,
  );

  const byCode = new Map<string, number>();
  let cityTotal = 0;
  for (const row of rows) {
    const count = num(row.count) ?? 0;
    cityTotal += count;
    if (num(row.here) === 1) byCode.set(row.code, (byCode.get(row.code) ?? 0) + count);
  }
  const categories = [...byCode.entries()].sort((a, b) => b[1] - a[1]);

  return {
    radiusM: Math.round(Math.sqrt(squareSqM / Math.PI)),
    periodLabel: periodLabel(start, now),
    periodDays: daysBetween(start, now),
    nearby: categories.reduce((sum, [, count]) => sum + count, 0),
    cityTotal,
    categories: categories.map(([code, count]) => ({ label: NOISE_SUBJECTS[code] ?? code, count })),
    source: { name: "Pittsburgh 311 service requests", url: "https://data.wprdc.org/dataset/pittsburgh-311-data" },
  };
}

interface AssessmentRow {
  PARID: string;
  USECODE: string | null;
  USEDESC: string | null;
  STORIES: string | null;
  YEARBLT: number | string | null;
  HOMESTEADFLAG: string | null;
}

interface CaseRow {
  id: string;
  status: string | null;
  kind: string | null;
  last: string | null;
  found: number;
  sections: string | null;
}

// Use codes for houses, with the number of homes each holds: single family, two, three and four
// family, townhouse and rowhouse.
const HOMES_BY_USE: Record<string, number> = { "010": 1, "020": 2, "030": 3, "040": 4, "060": 1, "070": 1 };
const CONDO_UNIT = "050";

/** [20, 39] from "APART:20-39 UNITS" and [40, null] from "APART:40+ UNITS": all the assessor says about a rental building's size. */
function apartmentRange(use: string | null): [number, number | null] | null {
  const match = /APART:\s*(\d+)(?:-(\d+)|\+) UNITS/.exec(use ?? "");
  return match ? [Number(match[1]), match[2] ? Number(match[2]) : null] : null;
}

/** The value that appears most often, so that one mistyped condo unit does not date the building. */
function mostCommon(values: number[]): number | null {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

// A case is open while the city holds an unresolved violation: cited and not yet fixed, sent to a
// magistrate, cleaned up by the city and billed to the owner as a lien, or under appeal.
// "Under Investigation" has no finding yet and "Ready to Close" has been fixed, so neither counts.
const OPEN_STATUSES = new Set(["In Violation", "In Court", "Clean & Lien", "Appealed"]);
// Section 108 of the property maintenance code: unsafe, dangerous or unfit structures, buildings
// placarded against occupancy, and orders to demolish. "Unsafe Structure (unsafe trees)" is a tree,
// not a building.
const UNSAFE =
  /unsafe structure(?! \(unsafe trees\))|dangerous structure|unfit for human occupancy|prohibited occupancy|imminent danger|order to demolish/i;
// On a lot the city has condemned, an open case about the building itself is a serious one
// whatever section it cites.
const ABOUT_THE_BUILDING = /vacant building|building maintenance|unsafe|fire/i;

// Building records hang off the lots that `enrich` found (see the note there on how an address is
// matched and where it can miss).
//   Assessment: every parcel on those lots. The county records year built and stories only for
//     houses and condo units, not for commercial property, and an apartment building of five or
//     more homes is commercial property. So a rental building has neither; its size is known only
//     as a band (5 to 19, 20 to 39, 40 or more), shown as a note. A condo building has a parcel
//     per unit: the units are counted, and their "stories" (the unit's own) are ignored.
//     The county does not publish owners' names in this table, so `owner` is always null.
//   Open issues: code enforcement cases from Permits, Licenses and Inspections (PLI) on those lots
//     that are still open. The table has a row per inspection; cases are counted, not rows.
//     Cases from Environmental Services (rubbish and recycling) are shown as a note, and cases from
//     Mobility and Infrastructure (sidewalks, utility poles, road cuts) are left out because many
//     are against a utility or a contractor, not the building.
//     In December 2026 the newest inspection in the table was dated 18 October 2026, although the
//     file is rewritten daily. Cases opened since then are missing.
//   Serious issues: open cases that cite an unsafe, dangerous or unfit structure, and open cases
//     about the building on a lot that is on the city's list of condemned buildings.
async function building(geo: Geo): Promise<BuildingFacts> {
  const sources = [
    { name: "Allegheny County property assessments", url: "https://data.wprdc.org/dataset/property-assessments" },
    { name: "Pittsburgh PLI, DOMI, and ES violations", url: "https://data.wprdc.org/dataset/pittsburgh-pli-violations-report" },
    { name: "Pittsburgh condemned properties", url: "https://data.wprdc.org/dataset/condemned-properties" },
  ];
  const issueLabel = "open code enforcement cases";
  const outside = geo.ids.outside ?? null;
  const outsideNote: BuildingNote | null = outside
    ? {
        label: "Outside the city",
        value: `This address is in ${outside}, not the City of Pittsburgh, so the city's code enforcement records do not cover it.`,
      }
    : null;
  const parcel = geo.ids.parcel;
  const lots = (geo.ids.lots ?? "").split(",").filter((lot) => LOT_ID.test(lot));
  if (!parcel || !PARCEL_ID.test(parcel) || lots.length === 0) {
    return {
      yearBuilt: null,
      floors: null,
      units: null,
      owner: null,
      openIssues: null,
      seriousIssues: null,
      issueLabel,
      notes: [
        outsideNote ?? {
          label: "Parcel",
          value: "This address could not be matched to a county parcel, so building records are missing.",
        },
      ],
      sources,
    };
  }
  const threeYearsAgo = isoDay(daysAgo(365 * 3));

  const [parcels, cases, condemned] = await Promise.all([
    sql<AssessmentRow>(
      `SELECT "PARID", "USECODE", "USEDESC", "STORIES", "YEARBLT", "HOMESTEADFLAG" FROM ${ASSESSMENT} ` +
        `WHERE ${onLots('"PARID"', lots)} ORDER BY "PARID" LIMIT 3000`,
    ),
    outside
      ? Promise.resolve([])
      : sql<CaseRow>(
          `SELECT casefile_number AS id, status, case_file_type AS kind, MAX(investigation_date) AS last, ` +
            `MAX(CASE WHEN investigation_outcome IN ('Violation Found', 'Violation Resolved', 'Taking Case To Court', ` +
            `'Filing Court Paperwork') THEN 1 ELSE 0 END) AS found, ` +
            `string_agg(DISTINCT violation_code_section_title, ' | ') AS sections FROM ${VIOLATIONS} ` +
            `WHERE ${onLots("parcel_id", lots)} GROUP BY 1, 2, 3`,
        ),
    outside
      ? Promise.resolve([])
      : sql<{ since: string | null }>(
          `SELECT MIN(create_date) AS since FROM ${CONDEMNED} WHERE ${onLots("parcel_id", lots)} ` +
            `AND inspection_status = 'Active' HAVING COUNT(*) > 0`,
        ),
  ]);

  const main: AssessmentRow | undefined =
    parcels.find((row) => row.PARID === parcel) ?? parcels.find((row) => !SPARE_LAND.has(row.USECODE ?? "")) ?? parcels[0];
  const use = main?.USECODE ?? "";
  const condoUnits = parcels.filter((row) => row.USECODE === CONDO_UNIT).length;
  const isCondo = condoUnits > 0 && (use === CONDO_UNIT || !(use in HOMES_BY_USE));
  const isHouse = !isCondo && use in HOMES_BY_USE;
  const units = isCondo ? condoUnits : isHouse ? HOMES_BY_USE[use] : null;
  const range = isCondo ? null : (parcels.map((row) => apartmentRange(row.USEDESC)).find(Boolean) ?? null);
  const years = (isCondo ? parcels : main ? [main] : [])
    .map((row) => num(row.YEARBLT))
    .filter((year): year is number => year !== null && year > 1600);
  const yearBuilt = mostCommon(years);
  const floors = isHouse ? num(main?.STORIES) : null;

  // One row per case; if a case appears under two statuses, the open one wins.
  const byCase = new Map<string, CaseRow>();
  for (const row of cases) {
    const existing = byCase.get(row.id);
    if (!existing || (OPEN_STATUSES.has(row.status ?? "") && !OPEN_STATUSES.has(existing.status ?? ""))) byCase.set(row.id, row);
  }
  const isOpen = (row: CaseRow) => OPEN_STATUSES.has(row.status ?? "");
  const recent = (row: CaseRow) => (row.last ?? "").slice(0, 10) >= threeYearsAgo;
  const department = (row: CaseRow) => row.id.split("-")[1];
  const all = [...byCase.values()];
  const pli = all.filter((row) => department(row) === "PLI");
  const open = pli.filter(isOpen);
  const condemnedSince = condemned[0]?.since ?? null;
  const unsafe = open.filter(
    (row) =>
      UNSAFE.test(`${row.kind ?? ""} | ${row.sections ?? ""}`) || (condemnedSince !== null && ABOUT_THE_BUILDING.test(row.kind ?? "")),
  ).length;
  const inCourt = open.filter((row) => row.status === "In Court").length;
  const fire = open.filter((row) => /fire/i.test(row.kind ?? "")).length;
  const closed = pli.filter((row) => row.status === "Closed" && num(row.found) === 1 && recent(row)).length;
  const rubbish = all.filter(
    (row) => department(row) === "ES" && (isOpen(row) || (num(row.found) === 1 && recent(row))),
  ).length;
  // A few cases mean more in a rowhouse than in a tower, so scale by the building's size.
  const size = units ?? range?.[0] ?? 1;

  const notes: BuildingNote[] = [];
  if (outsideNote) notes.push(outsideNote);
  if (unsafe > 0) notes.push({ label: "Unsafe structure", value: plural(unsafe, "open case"), bad: true });
  if (condemnedSince) {
    notes.push({
      label: "Condemned",
      value: `On the city's condemned list since ${monthYear(new Date(`${condemnedSince.slice(0, 10)}T00:00:00Z`))}`,
      bad: true,
    });
  }
  if (inCourt > 0) notes.push({ label: "Taken to court", value: plural(inCourt, "open case"), bad: true });
  if (fire > 0) notes.push({ label: "Fire safety", value: plural(fire, "open case"), bad: true });
  if (rubbish > 0) {
    notes.push({
      label: "Rubbish and recycling violations",
      value: `${plural(rubbish, "case")} in 3 years`,
      bad: rubbish > Math.max(4, size * 0.1),
    });
  }
  if (closed > 0) notes.push({ label: "Past code violations", value: `${plural(closed, "case")} closed in 3 years` });
  if (range && units === null) {
    notes.push({
      label: "Size",
      value: range[1] ? `${range[0]} to ${range[1]} apartments` : `${range[0]} or more apartments`,
    });
  }
  // The homestead tax exclusion is only given on an owner's main home.
  if (isHouse && main) {
    notes.push({
      label: "Owner lives here",
      value: main.HOMESTEADFLAG === "HOM" ? "Yes, per the county's tax records" : "No homestead tax exclusion is claimed",
    });
  }
  const parsed = parseLabel(geo.label);
  if (geo.ids.address && geo.ids.match === "near") {
    notes.push({
      label: "County's address",
      value: `The county has no parcel at this house number, so these records are for the closest one, ${geo.ids.address}`,
    });
  } else if (geo.ids.address && parsed && streetKey(parsed.street) !== streetKey(geo.ids.address.replace(/^\S+\s+/, ""))) {
    notes.push({ label: "County's address", value: `The county lists this building as ${geo.ids.address}` });
  }

  return {
    yearBuilt,
    floors: floors && floors > 0 ? Math.round(floors) : null,
    units: units && units > 0 ? units : null,
    owner: null,
    openIssues: outside ? null : open.length,
    seriousIssues: outside ? null : unsafe,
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
    `(?:units?|apartments|apts|condos|condominiums|dwellings|townhouses|townhomes)\\b`,
  "gi",
);
const STORY_ADDITION = new RegExp(`${A_NUMBER}[\\s-]*stor(?:y|ies|ey|eys)[\\s-]+(?:\\w+\\s+){0,2}addition\\b`, "i");

// Permits have no fields for height or homes; both appear only in the applicant's free-text
// description ("CONSTRUCT NEW 6-STORY, PODIUM BUILDING, WITH 224 DWELLING UNITS"). A figure is
// used only when every mention in the text agrees, because descriptions often also describe the
// building next door or the one being extended.
function agreedNumber(text: string, pattern: RegExp, max: number): number | null {
  const found = new Set<number>();
  for (const match of text.matchAll(pattern)) {
    const value = NUMBER_WORDS[match[1].toLowerCase()] ?? Number(match[1]);
    if (value >= 1 && value <= max) found.add(value);
  }
  return found.size === 1 ? [...found][0] : null;
}

// What a description has to name to be a building, and what shows it is something else.
// "building" followed by "construction", "permit", "code" or "core" is not the thing being built.
const BUILDING_WORDS = new RegExp(
  "\\b(?:" +
    [
      "dwellings?", "houses?", "homes?", "housing", "residences?", "duplex", "(?:single|two|three|multi|\\d)[\\s-]*family",
      "town\\s?ho(?:me|use)s?", "apartments?", "buildings?(?! (?:construction|permit|code|core))", "structures?",
      "church", "hospital", "hotel", "warehouse", "school", "station", "facility", "hall", "venue", "tower", "center",
      "barn", "parking (?:garage|structure|deck)", "superstructure", "shell", "units",
    ].join("|") +
    ")\\b",
  "i",
);
const OTHER_WORK = new RegExp(
  "\\b(?:" +
    [
      "signs?", "signage", "interior", "tenant", "tentant", "fit[\\s-]?outs?", "alterations?", "renovations?", "repairs?",
      "replace(?:ment)?", "reconfiguration", "existing", "addition", "accessory", "(?<!parking )garage", "carport", "shed",
      "decks?", "porch", "pergola", "pavill?ion", "gazebo", "plaza", "playground", "bleachers?", "fences?",
      "retaining walls?", "parking (?:lot|pad)", "pool", "ramp", "canopy", "pedestal", "dumpster", "solar", "antenna",
      "tent", "kiosk", "concession",
    ].join("|") +
    ")\\b",
  "i",
);
const NOT_WORK = /\bno work\b|\btemporary (?:occupancy|use)\b/i;
// Without a description, only the cost says what a "new construction" permit is for.
const UNDESCRIBED_BUILDING_DOLLARS = 250_000;

// The city files a great deal under "new construction" that is not a new building: the first
// fit-out of a shop or an office floor, signs, playgrounds, garages, decks and paperwork for
// occupancy. A permit is taken as a new building when its description names a building before it
// names any of those (so "apartment building with parking garage" counts and "wall sign at front
// of four story structure" does not), or names nothing but a height.
// About one new-construction permit in eight filed in the new application system has no
// description at all. Those are kept when the declared cost is at least $250,000 (a dozen permits
// in three years) and are labelled plainly as a new building.
function isNewBuilding(description: string | null, dollars: number): boolean {
  if (!description) return dollars >= UNDESCRIBED_BUILDING_DOLLARS;
  if (NOT_WORK.test(description)) return false;
  const built = BUILDING_WORDS.exec(description);
  const other = OTHER_WORK.exec(description);
  if (built) return !other || built.index < other.index;
  return !other && agreedNumber(description, STORIES, 80) !== null;
}

function buildingType(description: string, residential: boolean): string {
  if (/\btown\s?ho(?:me|use)s?\b/i.test(description)) return "townhouse";
  if (/(?:single|two|three|\b\d)[\s-]*family|\bduplex\b/i.test(description)) return "house";
  if (/apartment|dwelling units|multi[\s-]*family|residential/i.test(description)) return "apartment building";
  if (residential && /\b(?:house|dwelling)\b/i.test(description)) return "house";
  return "building";
}

/** "2558 Railroad St" from "2558 RAILROAD ST #627, Pittsburgh, PA 15222-". */
function permitAddress(address: string | null): string | null {
  const street = (address ?? "").split(",")[0].replace(/\s+#.*$/, "").trim();
  return street && /^\d/.test(street) ? titleCase(street) : null;
}

const PERMIT_STATUS: Record<string, string> = {
  Issued: "Permit issued",
  Completed: "Permit completed",
  Expired: "Permit expired",
  "Stop Work": "Stop work order",
};

interface Permit {
  permit_id: string;
  permit_type: string;
  work_type: string | null;
  work_description: string | null;
  residential: string | null;
  dollars: number | string | null;
  issue_date: string | null;
  parcel: string | null;
  address: string | null;
  lat: number | string | null;
  lng: number | string | null;
  status: string | null;
}

// "Major" additions: a building permit for an addition with a declared cost of at least this much
// whose description gives the addition a height ("6 STORY ADDITION TO EXISTING MUSEUM").
// Most addition and alteration permits are interior work, which nobody next door would call construction.
const MAJOR_ADDITION_DOLLARS = 1_000_000;

// The city moved building permits to a new application type in mid-2024, so each kind of work has
// an old name and a new one.
const BUILDING_PERMITS = `permit_type IN ('BUILDING', 'Building & Development Application')`;
const NEW_WORK = `work_type IN ('NEW CONSTRUCTION', 'New Construction')`;
const ADDITION_WORK = `work_type IN ('ADDITION / ALTERATION', 'Existing (alteration/addition)')`;

async function construction(geo: Geo): Promise<ConstructionStats | null> {
  // The city's permit office does not issue permits in the neighbouring municipalities.
  if (geo.ids.outside) return null;
  const since = daysAgo(365 * 3);
  const box = boxAround(geo.lat, geo.lng, CONSTRUCTION_RADIUS_M);
  const rows = await sql<Permit>(
    `SELECT permit_id, permit_type, work_type, work_description, commercial_or_residential AS residential, ` +
      `total_project_value AS dollars, issue_date, parcel_num AS parcel, address, latitude AS lat, longitude AS lng, status ` +
      `FROM ${PERMITS} WHERE issue_date >= '${isoDay(since)}' AND ${inNumericBox("latitude", "longitude", box)} ` +
      `AND ${BUILDING_PERMITS} AND (${NEW_WORK} OR (${ADDITION_WORK} AND total_project_value >= ${MAJOR_ADDITION_DOLLARS})) ` +
      `AND status <> 'Revoked' ORDER BY issue_date DESC LIMIT 1000`,
  );

  // A new building can hold a foundation permit, a superstructure permit and a permit per
  // townhouse, and a site can be permitted more than once. Keep one entry per parcel, led by the
  // new-building permit that says the most about it.
  const candidates = rows
    .map((row) => {
      const text = row.work_description ?? "";
      const dollars = num(row.dollars) ?? 0;
      const isNew = /new construction/i.test(row.work_type ?? "");
      const keep = isNew ? isNewBuilding(row.work_description, dollars) : STORY_ADDITION.test(text);
      const stories = agreedNumber(text, STORIES, 80);
      return { row, text, dollars, isNew, keep, stories };
    })
    .filter((candidate) => candidate.keep)
    .sort(
      (a, b) =>
        Number(b.isNew) - Number(a.isNew) ||
        Number(b.stories !== null) - Number(a.stories !== null) ||
        b.dollars - a.dollars,
    );

  const byParcel = new Map<string, Project>();
  for (const { row, text, isNew, stories } of candidates) {
    const lat = num(row.lat);
    const lng = num(row.lng);
    if (lat === null || lng === null) continue;
    const distance = distanceM(geo.lat, geo.lng, lat, lng);
    if (distance > CONSTRUCTION_RADIUS_M) continue;

    const filed = row.issue_date ? row.issue_date.slice(0, 10) : null;
    const status = row.status ? (PERMIT_STATUS[row.status] ?? "Permit in review") : null;
    const key = row.parcel || row.address || row.permit_id;
    const existing = byParcel.get(key);
    if (existing) {
      // Another permit for the same site: keep the first date and note if any permit is still running.
      if (filed && (!existing.filed || filed < existing.filed)) existing.filed = filed;
      if (row.status === "Issued" && existing.status === "Permit completed") existing.status = "Permit issued";
      continue;
    }
    const type = buildingType(text, row.residential === "Residential");
    const isHome = type === "house" || type === "townhouse";
    const units = isHome ? null : agreedNumber(text, UNITS, 2000);
    const parts = isNew
      ? [stories ? `New ${stories}-story ${type}` : `New ${type}`]
      : [stories ? `${stories}-story addition` : "Major addition"];
    if (units) parts.push(plural(units, "home"));
    byParcel.set(key, {
      label: parts.join(", "),
      address: permitAddress(row.address),
      lat,
      lng,
      stories,
      units,
      filed,
      status,
      distanceM: Math.round(distance),
    });
  }

  return {
    radiusM: CONSTRUCTION_RADIUS_M,
    sinceLabel: `permitted since ${monthYear(since)}`,
    projects: [...byParcel.values()].sort((a, b) => a.distanceM - b.distanceM),
    source: { name: "Pittsburgh PLI permits", url: "https://data.wprdc.org/dataset/pli-permits" },
  };
}

export const pittsburgh: CityAdapter = { id: "pittsburgh", enrich, crime, noise, building, construction };
