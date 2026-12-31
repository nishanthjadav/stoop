// Philadelphia adapter. Philadelphia does not use Socrata: the city publishes its tables through a
// Carto SQL endpoint (PostgreSQL with PostGIS), which needs no key. OpenDataPhilly
// (opendataphilly.org) is the catalogue that describes them.
//
//   incidents_part1_part2   Police crime incidents, 2006 to present       crime, loaded daily
//   opa_properties_public   Office of Property Assessment (OPA) records   address to parcel, year built, floors, owner
//   violations              L&I code violations                           open and past violations
//   complaints              L&I complaints                                heat, maintenance, and fire safety complaints
//   business_licenses       L&I business licenses                         rental licenses and the homes they cover
//   permits                 L&I building and zoning permits               new buildings
//   public_cases_fc         Philly311 service requests                    checked for noise; it has none (see `noise`)
//
// L&I is the Department of Licenses and Inspections. Every property the city taxes has a nine-digit
// OPA account number: `parcel_number` in the assessment table, `opa_account_num` in the L&I tables.
// A condominium building has one account per unit, so a building is identified here by the address
// the assessor files it under (`location`, for example "1512-14 SPRUCE ST"), which the L&I tables
// repeat in their `address` column.
//
// Every table has a point geometry, `the_geom`, so distances are measured by the database. Dates
// are timestamps, apart from the crime table's `dispatch_date`, which is the local day as text.
// The endpoint sits behind a filter that rejects some SQL outright; reading the system catalogue
// (pg_indexes) is one example. Check any new query against the live endpoint before relying on it.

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
import { daysAgo, daysBetween, distanceM, floatingIso, monthYear, num, periodLabel, plural, titleCase } from "../util";

const API = "https://phl.carto.com/api/v2/sql";

const CRIME_RADIUS_M = 400;
const CONSTRUCTION_RADIUS_M = 250;
const MATCH_RADIUS_M = 400;
// How far a parcel may be from the geocoded point to be taken as the building when nothing matches by address.
const NEAREST_PARCEL_M = 40;

interface SqlResponse<T> {
  rows?: T[];
}

/** Run one SQL statement against Philadelphia's Carto endpoint. */
async function sql<T = Record<string, string>>(query: string): Promise<T[]> {
  // A report waits for its slowest source, so give up after 15 seconds and show the rest.
  const data = await getJson<SqlResponse<T>>(`${API}?q=${encodeURIComponent(query)}`, { timeoutMs: 15_000 });
  if (!data.rows) throw new UpstreamError("phl.carto.com rejected a query");
  return data.rows;
}

/**
 * SQL that is true for rows within `radiusM` of the address. The final `false` measures on a
 * sphere, as `distanceM` does, so the database and this code agree on what is inside the circle.
 */
function within(geo: Geo, radiusM: number): string {
  const lat = Number(geo.lat);
  const lng = Number(geo.lng);
  const radius = Number(radiusM);
  if (![lat, lng, radius].every(Number.isFinite)) throw new Error("Philadelphia query needs a numeric point and radius");
  return `ST_DWithin(the_geom::geography, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography, ${radius}, false)`;
}

/** `2026-03-05`, the form the dates in these queries are written in. */
const isoDay = (date: Date) => floatingIso(date).slice(0, 10);

// Street names are written differently by the geocoder ("Benjamin Franklin Pkwy", or "South Broad
// Street" from OpenStreetMap) and the assessor ("BEN FRANKLIN PKWY", "S BROAD ST"), so both are
// reduced to the same abbreviations before comparing.
const STREET_WORDS: Record<string, string> = {
  street: "st", avenue: "ave", av: "ave", road: "rd", place: "pl", drive: "dr", court: "ct",
  terrace: "ter", terr: "ter", square: "sq", boulevard: "blvd", highway: "hwy", parkway: "pkwy",
  circle: "cir", lane: "ln", plaza: "plz", alley: "aly", walk: "wlk", pike: "pk", center: "ctr",
  north: "n", south: "s", east: "e", west: "w", saint: "st", mount: "mt",
  benjamin: "ben", christopher: "chris",
};
const STREET_SUFFIXES = new Set([
  "st", "ave", "rd", "pl", "dr", "ct", "ter", "sq", "blvd", "hwy", "pkwy", "cir", "ln", "plz",
  "aly", "wlk", "pk", "ctr", "way", "park", "row", "mall", "path",
]);

function streetTokens(street: string): string[] {
  return street
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => STREET_WORDS[word] ?? word);
}

/** "s broad st" from "South Broad Street". */
const streetKey = (street: string) => streetTokens(street).join(" ");

/** "s broad" from "South Broad Street": the name without its trailing "St", "Ave", and so on. */
function streetBody(street: string): string {
  const tokens = streetTokens(street);
  if (tokens.length > 1 && STREET_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(" ");
}

/** House number and street from a geocoded label such as "1815 John F Kennedy Blvd" or "1512-14 Spruce St". */
function parseLabel(label: string): { number: number; street: string } | null {
  const match = /^(\d{1,6})(?:[a-z]|\s*-\s*\d+[a-z]?)?\s+(.+)$/i.exec(label.trim());
  return match ? { number: Number(match[1]), street: match[2] } : null;
}

/** "SPRUCE ST" from the assessor's "1512-14 SPRUCE ST" or "1500S-40 JOHN F KENNEDY BLVD". */
const locationStreet = (location: string) => location.replace(/^\d+[A-Z]?(?:-\d+[A-Z]?)?\s+/i, "");

/**
 * The last house number an assessor's address covers. A range is written as the first number plus
 * the final digits of the last: 1512 with "14" is 1512 to 1514, and 1801 with "45" is 1801 to 1845.
 */
function rangeEnd(start: number, extension: string | null): number {
  if (!extension || !/^\d{1,4}$/.test(extension)) return start;
  const scale = 10 ** extension.length;
  const end = Math.floor(start / scale) * scale + Number(extension);
  // "1998" with "02" runs on into the next hundred.
  return end >= start ? end : end + scale;
}

interface ParcelRow {
  location: string;
  number: string | null;
  extension: string | null;
  suffix: string | null;
  account: string | null;
  lat: number | null;
  lng: number | null;
}

// How an address is matched to a building: the assessor's table is searched for properties within
// 400 m of the geocoded point whose address starts at, or up to a block before, the house number.
// Among those whose number or number range covers the house number (a range covers one side of the
// street, so odd stays with odd), a property on the same street wins. Failing that, one whose
// street differs only in its ending ("Washington Sq" against "Washington Square S") is accepted
// when exactly one address qualifies. Failing that too, the nearest property within 40 m of the
// point is used and marked as an approximate match, which the building topic says in a note.
// Properties whose number carries a letter ("1500S-40", the transit authority's holdings under
// the street) are only used when nothing else fits.
// Where it can miss: labels with no house number in a spot with no property within 40 m, and
// buildings the city files under another street (corner buildings, campuses) that stand farther
// than 40 m from where the geocoder puts the address. A miss leaves `ids.address` unset and the
// building topic reports that it found no record.
async function enrich(geo: Geo): Promise<Geo> {
  try {
    const parsed = parseLabel(geo.label);
    const byNumber = parsed
      ? `CASE WHEN house_number ~ '^[0-9]{1,6}$' THEN house_number::int END BETWEEN ${parsed.number - 98} AND ${parsed.number} OR `
      : "";
    // One row per address, not per account: a condominium tower is hundreds of accounts at one address.
    const rows = await sql<ParcelRow>(
      `SELECT location, house_number AS number, house_extension AS extension, suffix, ` +
        `COALESCE(MIN(CASE WHEN unit IS NULL THEN parcel_number END), MIN(parcel_number)) AS account, ` +
        `AVG(ST_Y(the_geom)) AS lat, AVG(ST_X(the_geom)) AS lng FROM opa_properties_public ` +
        `WHERE ${within(geo, MATCH_RADIUS_M)} AND location IS NOT NULL ` +
        `AND (${byNumber}${within(geo, NEAREST_PARCEL_M)}) GROUP BY 1, 2, 3, 4`,
    );
    const candidates = rows
      .filter((row) => row.location && /^\d{9}$/.test(row.account ?? ""))
      .map((row) => ({ row, distance: distanceM(geo.lat, geo.lng, num(row.lat) ?? 0, num(row.lng) ?? 0) }))
      .filter((candidate) => candidate.distance <= MATCH_RADIUS_M)
      .sort((a, b) => (a.row.suffix ? 1 : 0) - (b.row.suffix ? 1 : 0) || a.distance - b.distance);

    let match: (typeof candidates)[number] | undefined;
    let approximate = false;
    if (parsed) {
      const covering = candidates.filter(({ row }) => {
        const start = num(row.number);
        if (start === null) return false;
        if (start === parsed.number) return true;
        return parsed.number > start && parsed.number <= rangeEnd(start, row.extension) && (parsed.number - start) % 2 === 0;
      });
      match = covering.find(({ row }) => streetKey(locationStreet(row.location)) === streetKey(parsed.street));
      if (!match) {
        const body = streetBody(parsed.street);
        const similar = covering.filter(({ row }) => streetBody(locationStreet(row.location)) === body);
        if (new Set(similar.map(({ row }) => row.location)).size === 1) match = similar[0];
      }
    }
    if (!match) {
      match = candidates.find((candidate) => candidate.distance <= NEAREST_PARCEL_M);
      approximate = true;
    }
    if (!match) return geo;

    const ids: Record<string, string> = { ...geo.ids, opa: match.row.account ?? "", address: match.row.location };
    if (approximate) ids.match = "nearest";
    return { ...geo, ids };
  } catch {
    // The report still works without a parcel; only the building topic needs it.
    return geo;
  }
}

/** "Theft" from "Thefts", and "Robbery With a Firearm" from "Robbery Firearm". */
function offenseLabel(description: string): string {
  return titleCase(description)
    .replace(/^Thefts$/, "Theft")
    .replace(/^Homicide - Criminal$/, "Homicide")
    .replace(/^Vandalism\/Criminal Mischief$/, "Vandalism")
    .replace(/^Other Sex Offenses \(Not Commercialized\)$/, "Other Sex Offenses")
    .replace(/ (No )?Firearm$/, (_, without: string | undefined) => (without ? ", No Firearm" : " With a Firearm"));
}

// The crime table holds the offences the police report to the FBI: Part I (homicide, rape, robbery,
// aggravated assault, burglary, theft, vehicle theft, and arson) and Part II (other assaults, fraud,
// vandalism, drugs, weapons, and the rest). Unlike Boston's, it has no medical calls, lost property,
// or traffic accidents to leave out, so every row is counted.
async function crime(geo: Geo, radiusM: number = CRIME_RADIUS_M): Promise<CrimeStats> {
  const source = { name: "Philadelphia Police crime incidents", url: "https://opendataphilly.org/datasets/crime-incidents/" };
  // The table is loaded once a day and its newest day can be part-filled, so the period ends on
  // the day before the newest one. The row minimum keeps a stray misdated record from setting the
  // date. This answer and the city-wide total below are the same for every address, so they are
  // fetched once and reused for 12 hours.
  const days = await memo("philly:crime:days", 12 * HOURS, () =>
    sql<{ day: string }>(
      `SELECT dispatch_date AS day FROM incidents_part1_part2 WHERE dispatch_date >= '${isoDay(daysAgo(30))}' ` +
        `AND dispatch_date < '${isoDay(daysAgo(-2))}' GROUP BY 1 HAVING COUNT(*) >= 50 ORDER BY 1 DESC LIMIT 2`,
    ),
  );
  const newest = days[1]?.day ?? days[0]?.day;
  if (!newest || !/^\d{4}-\d{2}-\d{2}$/.test(newest)) throw new UpstreamError("Philadelphia's crime data has no recent incidents");

  // Twelve months ending on that day, and the twelve months before them. The table goes back to
  // 2006, so the earlier year is always there to compare with.
  const end = new Date(`${newest}T00:00:00Z`);
  const after = daysAgo(-1, end);
  const start = daysAgo(365, after);
  const previousStart = daysAgo(365, start);

  const [groups, city] = await Promise.all([
    sql<{ recent: number; offense: string | null; count: number }>(
      `SELECT CASE WHEN dispatch_date >= '${isoDay(start)}' THEN 1 ELSE 0 END AS recent, ` +
        `text_general_code AS offense, COUNT(*) AS count FROM incidents_part1_part2 ` +
        `WHERE dispatch_date >= '${isoDay(previousStart)}' AND dispatch_date < '${isoDay(after)}' ` +
        `AND ${within(geo, radiusM)} GROUP BY 1, 2`,
    ),
    // About one incident in six hundred has no location. Those are left out here too, so that
    // the city figure and the nearby figure are drawn from the same incidents.
    memo(`philly:crime:city:${isoDay(start)}`, 12 * HOURS, () =>
      sql<{ count: number }>(
        `SELECT COUNT(*) AS count FROM incidents_part1_part2 WHERE dispatch_date >= '${isoDay(start)}' ` +
          `AND dispatch_date < '${isoDay(after)}' AND the_geom IS NOT NULL`,
      ),
    ),
  ]);

  const byOffense = new Map<string, number>();
  let previous = 0;
  for (const group of groups) {
    const count = num(group.count) ?? 0;
    const offense = group.offense ?? "Other";
    if (num(group.recent) === 1) byOffense.set(offense, (byOffense.get(offense) ?? 0) + count);
    else previous += count;
  }
  const categories = [...byOffense.entries()].sort((a, b) => b[1] - a[1]);

  return {
    radiusM: radiusM,
    periodLabel: periodLabel(start, end),
    periodDays: daysBetween(start, after),
    nearby: categories.reduce((sum, [, count]) => sum + count, 0),
    nearbyPrevious: previous,
    cityTotal: num(city[0]?.count) ?? 0,
    categories: categories.slice(0, 5).map(([offense, count]) => ({ label: offenseLabel(offense), count })),
    source,
  };
}

// Philadelphia publishes no noise complaints at all, so there is nothing to count.
// Philly311 (`public_cases_fc`, about 480,000 requests a year) has never had a noise category:
// across the whole table, 2014 to the present, no service name mentions noise, and its free-text
// subject column is empty. The city sends noise from neighbours to the police on 911 and noise
// from businesses to Air Management Services in the health department, and neither publishes its
// complaints. L&I's complaint table has a "nuisance business" type (about 340 a year) that is not
// specifically noise. Checked December 2026 against the Carto tables, the OpenDataPhilly catalogue,
// and the city's ArcGIS services. If a noise dataset appears, count it here the way Boston's does.
async function noise(): Promise<NoiseStats | null> {
  return null;
}

interface AssessmentGroup {
  category: string | null;
  code: string | null;
  owner: string | null;
  owner2: string | null;
  year_built: string | null;
  estimated: string | null;
  stories: number | null;
  count: number;
}

// The assessor has two owner fields. The second holds either a second owner ("WATSON RODERIC" and
// "WATSON EMMA") or the rest of a name too long for the first ("KENNEDY BOULEVARD" and
// "ASSOCIATES I LP"). Words that only end a company's or an organisation's name tell them apart.
const NAME_CONTINUES =
  /\b(LLC|LP|L P|INC|CORP|CORPORATION|CO|COMPANY|LTD|ASSOC|ASSOCIATES|ASSN|ASSOCIATION|PARTNERSHIP|PARTNERS|TRUST|TR|FUND|HOLDINGS|PROPERTIES|REALTY|DEVELOPMENT|AUTHORITY|VENTURE|GROUP|CHURCH)\b/;

function ownerName(first: string | null, second: string | null): string | null {
  if (!first) return null;
  if (!second) return titleCase(first);
  return NAME_CONTINUES.test(second) ? titleCase(`${first} ${second}`) : `${titleCase(first)} and ${titleCase(second)}`;
}

/** [5, 50] from "APTS 5-50 UNITS MASONRY" and [100, null] from "APTS 100+ UNITS MASONRY": the assessor's size band for a rental building. */
function apartmentRange(code: string | null): [number, number | null] | null {
  const match = /APTS? (\d+)(?:-(\d+)|\+) UNITS/.exec(code ?? "");
  return match ? [Number(match[1]), match[2] ? Number(match[2]) : null] : null;
}

// What the city calls the cases it treats as more than routine, with the label shown for each.
const SERIOUS_PRIORITIES: Record<string, string> = {
  "IMMINENTLY DANGEROUS": "Imminently dangerous",
  UNSAFE: "Unsafe structure",
  UNFIT: "Unfit for occupancy",
  HAZARDOUS: "Hazardous conditions",
};

// Complaint types that are about the state of a home. Vendor, plastic bag, zoning, and business
// license complaints are filed against the same addresses and say nothing about living there.
const HOME_COMPLAINT = /PROPERTY MAINTENANCE|WITHOUT HEAT|FIRE SAFETY|SEWAGE|STRUCTURALLY DEFICIENT|^EMERGENCY$|BUILDING CERT/;

// Building records hang off the assessor's address that `enrich` found (see the note there on how
// an address is matched and where it can miss).
//   Assessment: every account at the address. A condominium building is one account per unit, so
//     the accounts are counted as homes and the floor count, which for a unit is the unit's own,
//     is left out. A rental building is one account with no unit count; the assessor only gives a
//     size band ("APTS 5-50 UNITS"), shown as a note when nothing better is known.
//   Homes: the rental licenses at the address say how many homes each covers, which is the only
//     exact count the city publishes for a rental building. The newest license is used when none
//     is active, since a building does not shrink when its paperwork lapses.
//   Open issues: L&I code violations (building, fire, and property maintenance codes) at the
//     address with the status OPEN, however old. About 1 in 70 violations has no address and
//     cannot be matched. Vending confiscations are filed in the same table and are left out.
//   Notes: L&I complaints from the last three years are requests to inspect, not findings, so
//     they are shown as counts beside the violations and never added to them.
async function building(geo: Geo): Promise<BuildingFacts> {
  const sources = [
    { name: "Philadelphia property assessments", url: "https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history/" },
    { name: "L&I code violations", url: "https://opendataphilly.org/datasets/licenses-and-inspections-code-violations/" },
    { name: "L&I complaints", url: "https://opendataphilly.org/datasets/licenses-and-inspections-complaints/" },
    { name: "L&I business licenses", url: "https://opendataphilly.org/datasets/licenses-and-inspections-business-licenses/" },
  ];
  const issueLabel = "open code violations";
  const address = geo.ids.address;
  if (!address) {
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
  const here = `'${sqlString(address)}'`;
  const threeYearsAgo = isoDay(daysAgo(365 * 3));

  const [lots, violations, complaints, licenses] = await Promise.all([
    sql<AssessmentGroup>(
      `SELECT category_code_description AS category, building_code_description AS code, owner_1 AS owner, ` +
        `owner_2 AS owner2, year_built, year_built_estimate AS estimated, number_stories AS stories, COUNT(*) AS count ` +
        `FROM opa_properties_public WHERE location = ${here} GROUP BY 1, 2, 3, 4, 5, 6, 7 ORDER BY 8 DESC LIMIT 2000`,
    ),
    sql<{ status: string | null; priority: string | null; count: number }>(
      `SELECT violationstatus AS status, caseprioritydesc AS priority, COUNT(*) AS count FROM violations ` +
        `WHERE address = ${here} AND (casetype IS NULL OR casetype <> 'VENDING CONFISCATION') ` +
        `AND (violationstatus = 'OPEN' OR violationdate >= '${threeYearsAgo}') GROUP BY 1, 2`,
    ),
    sql<{ kind: string | null; count: number }>(
      `SELECT complaintcodename AS kind, COUNT(*) AS count FROM complaints WHERE address = ${here} ` +
        `AND complaintdate >= '${threeYearsAgo}' AND (complaintstatus IS NULL OR complaintstatus <> 'CANCELLED') GROUP BY 1`,
    ),
    sql<{ status: string | null; category: string | null; units: number | null; expires: string | null }>(
      `SELECT licensestatus AS status, rentalcategory AS category, numberofunits AS units, expirationdate AS expires ` +
        `FROM business_licenses WHERE licensetype = 'Rental' AND address = ${here} ORDER BY expirationdate DESC NULLS LAST LIMIT 1000`,
    ),
  ]);

  // The largest group of accounts stands for the building: in a condominium that is its homes.
  const lot: AssessmentGroup | undefined = lots[0];
  const accounts = (rows: AssessmentGroup[]) => rows.reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
  // Parking spaces and storage lockers are sold as condominium units too, and taxed as "single family".
  const houses = accounts(
    lots.filter((row) => row.category === "SINGLE FAMILY" && !/PARKING|STORAGE|VACANT|PKG LOT/.test(row.code ?? "")),
  );
  const hasApartments = lots.some((row) => /MULTI FAMILY|APARTMENTS|MIXED USE/.test(row.category ?? ""));
  const range = lots.map((row) => apartmentRange(row.code)).find((found) => found !== null) ?? null;
  // A condominium unit's "stories" are the unit's own, usually 1, so only whole buildings are read.
  const floors = Math.max(0, ...lots.filter((row) => !/CONDO/.test(row.code ?? "")).map((row) => num(row.stories) ?? 0));
  const yearBuilt = num(lot?.year_built);

  // An owner is named only when one name holds most of the accounts, as a landlord's does.
  const byOwner = new Map<string, number>();
  for (const row of lots) {
    const name = ownerName(row.owner, row.owner2);
    if (name) byOwner.set(name, (byOwner.get(name) ?? 0) + (num(row.count) ?? 0));
  }
  const [topOwner] = [...byOwner.entries()].sort((a, b) => b[1] - a[1]);
  const owner = topOwner && topOwner[1] * 2 > accounts(lots) ? topOwner[0] : null;

  // Hotels hold rental licenses too; their rooms are not homes.
  const homeLicenses = licenses.filter((row) => row.category !== "Hotel");
  const active = homeLicenses.filter((row) => row.status === "Active");
  const licensedHomes = (rows: typeof licenses) => rows.reduce((sum, row) => sum + (num(row.units) ?? 0), 0);
  const newest = homeLicenses[0];
  const licensed = active.length > 0 ? licensedHomes(active) : (num(newest?.units) ?? 0);
  const units = licensed > 0 ? Math.max(licensed, houses) : !hasApartments && houses > 0 ? houses : null;

  const count = (rows: { count: number }[]) => rows.reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
  const open = violations.filter((row) => row.status === "OPEN");
  const serious = open.filter((row) => (row.priority ?? "") in SERIOUS_PRIORITIES);
  const closed = count(violations) - count(open);

  const homeComplaints = complaints.filter((row) => HOME_COMPLAINT.test(row.kind ?? ""));
  const heat = count(homeComplaints.filter((row) => /WITHOUT HEAT/.test(row.kind ?? "")));
  const fire = count(homeComplaints.filter((row) => /FIRE SAFETY/.test(row.kind ?? "")));
  // A few complaints mean more in a rowhouse than in a tower, so scale by the building's size.
  const size = units ?? range?.[0] ?? 1;
  // Complaints about a home come from the people living in it, so "none" says nothing about an
  // office block or a museum, and a count there is not held against the building.
  const residential = houses > 0 || hasApartments || homeLicenses.length > 0;

  const notes: BuildingNote[] = [];
  for (const [priority, label] of Object.entries(SERIOUS_PRIORITIES)) {
    const found = count(serious.filter((row) => row.priority === priority));
    if (found > 0) notes.push({ label, value: plural(found, "open violation"), bad: true });
  }
  if (active.length > 0) {
    const expires = active.map((row) => row.expires ?? "").sort().pop();
    const until = expires ? `, through ${monthYear(new Date(expires))}` : "";
    notes.push({
      label: "Rental license",
      value:
        active.length === 1
          ? `Active for ${plural(licensed, "home")}${until}`
          : `${plural(active.length, "active license")} covering ${plural(licensed, "home")}`,
    });
  } else if (newest?.status === "Revoked") {
    notes.push({ label: "Rental license", value: "Revoked by the city", bad: true });
  } else if (newest?.expires && daysBetween(new Date(newest.expires), new Date()) <= 365 * 2) {
    // Shown without judgement: a lapse can mean an overdue renewal, a sale, or a building no longer rented.
    notes.push({ label: "Rental license", value: `The last one on record lapsed in ${monthYear(new Date(newest.expires))}` });
  }
  if (homeComplaints.length > 0 || residential) {
    const total = count(homeComplaints);
    notes.push({
      label: "Maintenance and safety complaints",
      value: total === 0 ? "None in 3 years" : `${plural(total, "complaint")} in 3 years`,
      bad: residential && total > Math.max(4, size * 0.1),
    });
  }
  if (heat > 0) {
    notes.push({ label: "No heat", value: `${plural(heat, "complaint")} in 3 years`, bad: residential && heat > size * 0.02 });
  }
  if (fire > 0) notes.push({ label: "Fire safety", value: `${plural(fire, "complaint")} in 3 years` });
  if (closed > 0) notes.push({ label: "Past code violations", value: `${plural(closed, "violation")} closed in 3 years` });
  if (range && units === null) {
    notes.push({
      label: "Size",
      value: range[1] ? `${range[0]} to ${range[1]} apartments` : `${range[0]} or more apartments`,
    });
  }
  if (yearBuilt && yearBuilt > 1600 && lot?.estimated === "Y") {
    notes.push({ label: "Year built", value: "An estimate by the city's assessor" });
  }
  const parsed = parseLabel(geo.label);
  const sameAsTyped =
    !!parsed && streetKey(`${parsed.number} ${parsed.street}`) === streetKey(address) && geo.ids.match !== "nearest";
  if (!sameAsTyped) {
    notes.push({
      label: "City's address",
      value:
        geo.ids.match === "nearest"
          ? `No exact match, so this is the nearest building on record, ${titleCase(address)}`
          : `The city lists this building as ${titleCase(address)}`,
    });
  }

  return {
    yearBuilt: yearBuilt && yearBuilt > 1600 ? yearBuilt : null,
    floors: floors > 0 ? Math.round(floors) : null,
    units: units && units > 0 ? units : null,
    owner,
    openIssues: count(open),
    seriousIssues: count(serious),
    issueLabel,
    notes,
    sources,
  };
}

interface Permit {
  permitnumber: string;
  kind: string;
  stories: number | null;
  units: number | null;
  occupancy: string | null;
  issued: string | null;
  status: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
}

/** What a permit's status means to someone living nearby. */
function permitStatus(status: string | null): string | null {
  if (!status) return null;
  if (status === "Completed") return "Completed";
  if (status === "Expired") return "Permit expired";
  if (status === "Stop Work") return "Stop work order";
  // "Issued", and the "Amendment ..." statuses of a permit being revised after it was issued.
  return "Permit issued";
}

// New buildings are building permits (residential for houses and duplexes, commercial for everything
// larger, apartment blocks included) whose type of work is new construction. Demolitions are left
// out so that the count is of new buildings only, as in every other city. Additions are left out
// because the table has no cost or size to tell a rear deck from three new floors.
// Stories and homes come from the permit's own fields. Both are entered by hand: about 1 permit in
// 25 gives a story count that differs from its description, and on a commercial permit the unit
// count is only a count of homes when the occupancy is residential (a car wash is "1 unit").
async function construction(geo: Geo): Promise<ConstructionStats> {
  const since = daysAgo(365 * 3);
  const rows = await sql<Permit>(
    `SELECT permitnumber, permitdescription AS kind, numberofstories AS stories, numberofunits AS units, ` +
      `occupancytype AS occupancy, permitissuedate AS issued, status, address, ST_Y(the_geom) AS lat, ST_X(the_geom) AS lng ` +
      `FROM permits WHERE permitissuedate >= '${isoDay(since)}' AND ${within(geo, CONSTRUCTION_RADIUS_M + 1)} ` +
      `AND permitdescription IN ('Residential Building Permit', 'Commercial Building Permit') AND typeofwork LIKE 'New Construction%' ` +
      `AND status NOT IN ('Cancelled', 'Withdrawn') ORDER BY permitissuedate DESC LIMIT 500`,
  );

  // A permit can be issued more than once for the same site. Keep one entry per address.
  const byAddress = new Map<string, Project>();
  for (const row of rows) {
    const lat = num(row.lat);
    const lng = num(row.lng);
    if (lat === null || lng === null) continue;
    const distance = distanceM(geo.lat, geo.lng, lat, lng);
    if (distance > CONSTRUCTION_RADIUS_M) continue;
    const homes = row.kind === "Residential Building Permit" || /\bR-\d/.test(row.occupancy ?? "");
    // Sheds, pavilions, and guard booths are permitted as new construction too.
    if (!homes && /^U Utility and Miscellaneous$/.test(row.occupancy ?? "")) continue;

    const filed = row.issued ? row.issued.slice(0, 10) : null;
    const status = permitStatus(row.status);
    const key = row.address ? row.address.toUpperCase().replace(/\s+/g, " ").trim() : row.permitnumber;
    const existing = byAddress.get(key);
    if (existing) {
      // An earlier permit for the same site: keep the first date and note if any permit is still live.
      if (filed && (!existing.filed || filed < existing.filed)) existing.filed = filed;
      if (status === "Permit issued" || status === "Stop work order") existing.status = status;
      continue;
    }
    const stories = (num(row.stories) ?? 0) > 0 ? Math.round(num(row.stories) ?? 0) : null;
    const units = homes && (num(row.units) ?? 0) > 0 ? num(row.units) : null;
    const type = homes ? "building" : "commercial building";
    const parts = [stories ? `New ${stories}-story ${type}` : `New ${type}`];
    if (units) parts.push(plural(units, "home"));
    byAddress.set(key, {
      label: parts.join(", "),
      address: row.address ? titleCase(row.address) : null,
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
    projects: [...byAddress.values()].sort((a, b) => a.distanceM - b.distanceM),
    source: {
      name: "L&I building and zoning permits",
      url: "https://opendataphilly.org/datasets/licenses-and-inspections-building-and-zoning-permits/",
    },
  };
}

export const philly: CityAdapter = { id: "philly", enrich, crime, noise, building, construction };
