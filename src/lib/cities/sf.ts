// San Francisco adapter. Every dataset here is on DataSF (Socrata) and needs no key.
//
//   wg3w-h783  Police Department Incident Reports: 2018 to Present   crime, updated daily
//   vw6y-z8j6  311 Cases                                             noise complaints
//   3mea-di5p  Addresses - Enterprise Addressing System              address to parcel (block and lot)
//   wv5m-vpq2  Assessor Historical Secured Property Tax Rolls        year built, stories, units by parcel, yearly
//   gm2e-bten  Department of Building Inspection Complaints          open complaints and notices of violation
//   5cei-gny5  Eviction Notices (Rent Board)                         eviction notices, published by block only
//   beah-shgi  Soft-Story Properties                                 mandatory earthquake retrofit list
//   i98e-djp9  Building Permits                                      new buildings and additions
//
// Parcels are identified by block and lot ("0813006" is block 0813, lot 006), which the city's
// address file gives for a street address. San Francisco does not publish owner names.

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
import { HOURS, memo, soda, sqlString } from "../sources/http";
import { daysAgo, daysBetween, distanceM, floatingIso, monthYear, num, periodLabel, plural, titleCase } from "../util";

// DataSF moved from data.sfgov.org, which now answers every request with a redirect to this host.
const HOST = "data.sf.gov";
const CRIME_RADIUS_M = 400;
const NOISE_RADIUS_M = 200;
const CONSTRUCTION_RADIUS_M = 250;

/** "8TH" from "08th", "MARKET" from "Market": street words in the form every dataset can be compared in. */
function streetWords(text: string): string[] {
  return text
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .map((word) => word.replace(/^0+(?=\d)/, ""));
}

const DIRECTIONS: Record<string, string> = { N: "NORTH", S: "SOUTH", E: "EAST", W: "WEST" };

interface EasAddress {
  address_number_suffix?: string;
  street_name?: string;
  street_type?: string;
  parcel_number?: string;
  latitude?: string;
  longitude?: string;
  nhood?: string;
}

async function enrich(geo: Geo): Promise<Geo> {
  try {
    const house = /^\s*(\d+)/.exec(geo.label)?.[1] ?? /^\s*(\d+)/.exec(geo.input)?.[1];
    if (!house) return geo;
    // The geocoder's point is interpolated along the street, so look for the same house number
    // nearby and then pick the row on the street that was asked for.
    const rows = await soda<EasAddress>(HOST, "3mea-di5p", {
      select: "address_number_suffix, street_name, street_type, parcel_number, latitude, longitude, nhood",
      where: `within_circle(point, ${geo.lat}, ${geo.lng}, 250) AND address_number = ${Number(house)}`,
      limit: 50,
    });
    // What was typed counts too, up to the first comma, because the census renames some streets.
    const asked = new Set(streetWords(`${geo.label} ${geo.input.split(",")[0]}`));
    for (const [short, long] of Object.entries(DIRECTIONS)) if (asked.has(short)) asked.add(long);

    let best: { row: EasAddress; score: number; matched: number; distance: number } | null = null;
    for (const row of rows) {
      const lat = num(row.latitude);
      const lng = num(row.longitude);
      if (!row.street_name || lat === null || lng === null) continue;
      const words = streetWords(row.street_name);
      const matched = words.filter((word) => asked.has(word)).length;
      const candidate = {
        row,
        score: matched / words.length,
        matched,
        // "33 A 08TH ST" is a side entrance; prefer the plain "33 08TH ST".
        distance: distanceM(geo.lat, geo.lng, lat, lng) + (row.address_number_suffix ? 1000 : 0),
      };
      const better =
        !best ||
        candidate.score > best.score ||
        (candidate.score === best.score && candidate.matched > best.matched) ||
        (candidate.score === best.score && candidate.matched === best.matched && candidate.distance < best.distance);
      if (better) best = candidate;
    }
    // More than half the street's words must match: the census spells some names differently
    // ("Carlton P Goodlett" for "Carlton B Goodlett"), but a different street must not pass.
    if (!best || best.score <= 0.5) return geo;

    const ids: Record<string, string> = { ...geo.ids, streetNumber: house, streetName: best.row.street_name! };
    if (best.row.street_type) ids.streetType = best.row.street_type;
    if (best.row.parcel_number) ids.blocklot = best.row.parcel_number;
    return { ...geo, ids, neighborhood: best.row.nhood ?? geo.neighborhood };
  } catch {
    // The report still works without a parcel; only the building topic needs it.
    return geo;
  }
}

// Report types the police file mixes in that are not a crime at that place: found and lost
// property, missing people, recovered or towed vehicles, death and fire reports, collisions,
// courtesy reports for other agencies, case paperwork, "suspicious occurrence" calls, and
// arrests on a warrant issued for something that happened elsewhere. Rows with no category
// are dropped by the same test.
const NOT_CRIME = [
  "Non-Criminal",
  "Lost Property",
  "Missing Person",
  "Recovered Vehicle",
  "Vehicle Impounded",
  "Vehicle Misplaced",
  "Suspicious Occ",
  "Suspicious",
  "Miscellaneous Investigation",
  "Case Closure",
  "Courtesy Report",
  "Fire Report",
  "Suicide",
  "Traffic Collision",
  "Other",
  "Warrant",
];

async function crime(geo: Geo, radiusM: number = CRIME_RADIUS_M): Promise<CrimeStats> {
  const source = {
    name: "SFPD incident reports",
    url: "https://data.sf.gov/Public-Safety/Police-Department-Incident-Reports-2018-to-Present/wg3w-h783",
  };
  // The file is refreshed daily but reports for the newest days are still arriving, so anchor on
  // its newest record and count the 12 complete months before it.
  // The newest record and the city-wide total are the same for every address, so both are
  // fetched once and reused for 12 hours.
  const [latest] = await memo("sf:crime:latest", 12 * HOURS, () =>
    soda<{ latest: string }>(HOST, "wg3w-h783", {
      select: "max(incident_datetime) as latest",
      where: `incident_datetime <= '${floatingIso(new Date())}'`,
    }),
  );
  const newest = new Date(`${latest.latest.slice(0, 10)}T00:00:00Z`);
  const dayAfter = new Date(newest.getTime() + 86_400_000);
  // `until` is the first day after the period: the start of the month the newest record is in,
  // or of the next month when that record falls on the last day of its month.
  const until = new Date(Date.UTC(dayAfter.getUTCFullYear(), dayAfter.getUTCMonth(), 1));
  const start = new Date(Date.UTC(until.getUTCFullYear() - 1, until.getUTCMonth(), 1));
  const end = new Date(until.getTime() - 86_400_000);
  const yearEarlier = (date: Date) => new Date(Date.UTC(date.getUTCFullYear() - 1, date.getUTCMonth(), 1));

  const range = (from: Date, to: Date) =>
    `incident_datetime >= '${floatingIso(from)}' AND incident_datetime < '${floatingIso(to)}'`;
  // One incident has a row per offence and more rows for each follow-up ("supplement") report,
  // so leave the supplements out and count incident numbers, not rows.
  const crimes = [
    "report_type_description not like '%Supplement%'",
    `incident_category not in (${NOT_CRIME.map((name) => `'${sqlString(name)}'`).join(", ")})`,
  ].join(" AND ");
  const near = `within_circle(point, ${geo.lat}, ${geo.lng}, ${radiusM})`;
  const incidents = "count(distinct incident_number) as count";

  const [categories, nearby, city, previous] = await Promise.all([
    soda<{ incident_category: string; count: string }>(HOST, "wg3w-h783", {
      select: `incident_category, ${incidents}`,
      where: `${crimes} AND ${near} AND ${range(start, until)}`,
      group: "incident_category",
      order: "count DESC",
      limit: 5,
    }),
    soda<{ count: string }>(HOST, "wg3w-h783", {
      select: incidents,
      where: `${crimes} AND ${near} AND ${range(start, until)}`,
    }),
    // About 4% of incidents (mostly online reports) have no location and can never be "nearby",
    // so the city figure counts mapped incidents only to compare like with like.
    memo(`sf:crime:city:${floatingIso(start)}`, 12 * HOURS, () =>
      soda<{ count: string }>(HOST, "wg3w-h783", {
        select: incidents,
        where: `${crimes} AND point IS NOT NULL AND ${range(start, until)}`,
      }),
    ),
    soda<{ count: string }>(HOST, "wg3w-h783", {
      select: incidents,
      where: `${crimes} AND ${near} AND ${range(yearEarlier(start), yearEarlier(until))}`,
    }),
  ]);

  return {
    radiusM: radiusM,
    periodLabel: periodLabel(start, end),
    periodDays: daysBetween(start, until),
    nearby: num(nearby[0]?.count) ?? 0,
    nearbyPrevious: num(previous[0]?.count),
    cityTotal: num(city[0]?.count) ?? 0,
    // An incident with two offences appears under both categories, so these can add up to more than `nearby`.
    categories: categories.map((row) => ({ label: row.incident_category, count: num(row.count) ?? 0 })),
    source,
  };
}

const NOISE_LABELS: Record<string, string> = {
  other_excessive_noise: "Other excessive noise",
  other_reallocate: "Other",
  amplified_sound_electronics: "Amplified sound",
  entertainment: "Entertainment venue",
  major_event_venue: "Major event venue",
  construction_private_property: "Construction on private property",
  construction_public: "Public construction",
  garbage_recycling_collection: "Garbage and recycling collection",
  vehicle_car_alarm: "Car alarm",
  protest_speech_bullhorns: "Protest or bullhorn",
};

async function noise(geo: Geo): Promise<NoiseStats> {
  const end = new Date();
  const start = daysAgo(365, end);
  const period = `service_name = 'Noise' AND requested_datetime >= '${floatingIso(start)}'`;
  const [categories, city] = await Promise.all([
    soda<{ service_subtype?: string; count: string }>(HOST, "vw6y-z8j6", {
      select: "service_subtype, count(*) as count",
      where: `${period} AND within_circle(point_geom, ${geo.lat}, ${geo.lng}, ${NOISE_RADIUS_M})`,
      group: "service_subtype",
      order: "count DESC",
    }),
    soda<{ count: string }>(HOST, "vw6y-z8j6", { select: "count(*) as count", where: period }),
  ]);
  const label = (subtype?: string) => {
    if (!subtype) return "General";
    const words = subtype.replace(/_/g, " ").trim();
    return NOISE_LABELS[subtype] ?? words.charAt(0).toUpperCase() + words.slice(1);
  };
  return {
    radiusM: NOISE_RADIUS_M,
    periodLabel: "the last 12 months",
    periodDays: 365,
    nearby: categories.reduce((sum, row) => sum + (num(row.count) ?? 0), 0),
    cityTotal: num(city[0]?.count) ?? 0,
    categories: categories.slice(0, 5).map((row) => ({ label: label(row.service_subtype), count: num(row.count) ?? 0 })),
    source: {
      name: "SF 311 cases",
      url: "https://data.sf.gov/City-Infrastructure/311-Cases/vw6y-z8j6",
    },
  };
}

interface RollRow {
  closed_roll_year: string;
  use_definition?: string;
  property_class_code_definition?: string;
  year_property_built?: string;
  number_of_stories?: string;
  number_of_units?: string;
  count: string;
}

/** Careful wording: the 1979 rule has exceptions the city's data cannot show. */
function rentControlNote(yearBuilt: number, condo: boolean, units: number | null): BuildingNote {
  const rule = "rent control generally applies to rentals in buildings built before June 1979";
  if (yearBuilt < 1979) {
    const exception = condo
      ? "Condos are often exempt from the rent cap, so ask before signing."
      : units === 1
        ? "Single-family homes are often exempt from the rent cap, so ask before signing."
        : "Some units are exempt, so confirm with the landlord or the Rent Board.";
    return { label: "Rent control", value: `Likely covered: built ${yearBuilt}, and ${rule}. ${exception}` };
  }
  if (yearBuilt === 1979) {
    return {
      label: "Rent control",
      value: `Unclear: built 1979, and ${rule}. Ask the landlord or the Rent Board which side of the date it falls on.`,
    };
  }
  return {
    label: "Rent control",
    value: `Likely not covered by the rent cap: built ${yearBuilt}, and ${rule}. Eviction protections can still apply.`,
  };
}

async function building(geo: Geo): Promise<BuildingFacts> {
  const sources = [
    { name: "SF Assessor property tax rolls", url: "https://data.sf.gov/Housing-and-Buildings/Assessor-Historical-Secured-Property-Tax-Rolls/wv5m-vpq2" },
    { name: "DBI complaints", url: "https://data.sf.gov/Housing-and-Buildings/Department-of-Building-Inspection-Complaints-All-D/gm2e-bten" },
  ];
  const issueLabel = "open building complaints";
  const parcel = /^(\d{4}[A-Z]?)(\d{3}[A-Z]?)$/.exec(geo.ids.blocklot ?? "");
  if (!parcel) {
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
  const [, block, lot] = parcel;
  const house = /^\d+$/.test(geo.ids.streetNumber ?? "") ? geo.ids.streetNumber : null;
  const street = geo.ids.streetName?.toUpperCase() ?? null;
  const threeYearsAgo = floatingIso(daysAgo(365 * 3));
  const fiveYearsAgo = floatingIso(daysAgo(365 * 5));

  // The address file often points at the land parcel while the assessor and the building
  // inspectors file a large building under the lots carved out of it (one per condo, or one each
  // for the apartments, offices and garage). So match the lot, or the same street address in the block.
  let onRoll = `lot = '${lot}'`;
  let inComplaints = `lot = '${lot}'`;
  if (house && street) {
    // Roll addresses look like "0000 1390 MARKET              ST0000": name cut to 20 characters.
    const padded = `${house.padStart(4, "0")} ${street.slice(0, 20)}${street.length < 20 ? " " : ""}`;
    onRoll = `(${onRoll} OR property_location like '% ${sqlString(padded)}%')`;
    // Complaints spell numbered streets "8th" where the address file has "08TH".
    const plain = street.replace(/^0+(?=\d)/, "");
    inComplaints = `(${inComplaints} OR (street_number = '${house}' AND upper(street_name) = '${sqlString(plain)}'))`;
  }
  const hundred = house ? Math.floor(Number(house) / 100) * 100 : null;
  const blockFace = street && hundred !== null ? `${hundred} BLOCK OF ${street}` : null;

  const [roll, complaints, softStory, evictions] = await Promise.all([
    soda<RollRow>(HOST, "wv5m-vpq2", {
      select:
        "closed_roll_year, use_definition, property_class_code_definition, year_property_built, number_of_stories, number_of_units, count(*) as count",
      where: `closed_roll_year >= ${new Date().getUTCFullYear() - 3} AND block = '${block}' AND ${onRoll}`,
      group:
        "closed_roll_year, use_definition, property_class_code_definition, year_property_built, number_of_stories, number_of_units",
      order: "closed_roll_year DESC",
      limit: 500,
    }),
    soda<{ open?: string; cited?: string; escalated?: string; housing?: string }>(HOST, "gm2e-bten", {
      select: [
        "sum(case(status = 'Active', 1, true, 0)) as open",
        "sum(case(status = 'Active' AND date_1st_nov_issued IS NOT NULL, 1, true, 0)) as cited",
        "sum(case(status = 'Active' AND (director_hearing_date IS NOT NULL OR date_referred_to_city_attorney IS NOT NULL), 1, true, 0)) as escalated",
        `sum(case(date_filed >= '${threeYearsAgo}' AND assigned_division = 'Housing Inspection Services', 1, true, 0)) as housing`,
      ].join(", "),
      where: `block = '${block}' AND ${inComplaints}`,
    }),
    // This list writes some lots without leading zeros ("43" for "043").
    soda<{ status?: string }>(HOST, "beah-shgi", {
      select: "status",
      where: `block = '${block}' AND lot in ('${lot}', '${lot.replace(/^0+(?=.)/, "")}')`,
      limit: 1,
    }),
    // The Rent Board publishes the block an eviction notice was served on ("1300 Block Of Market
    // Street"), never the building, so this can only be counted for the block face.
    blockFace
      ? soda<{ total?: string; no_fault?: string }>(HOST, "5cei-gny5", {
          select: [
            "count(*) as total",
            "sum(case(owner_move_in OR ellis_act_withdrawal OR demolition OR condo_conversion OR capital_improvement OR substantial_rehab OR development, 1, true, 0)) as no_fault",
          ].join(", "),
          where: [
            `file_date >= '${fiveYearsAgo}'`,
            `within_circle(shape, ${geo.lat}, ${geo.lng}, 400)`,
            `(upper(address) = '${sqlString(blockFace)}' OR upper(address) like '${sqlString(blockFace)} %')`,
          ].join(" AND "),
        })
      : Promise.resolve([]),
  ]);

  // The roll is published once a year; use the newest year that has this building.
  const rollYear = roll[0]?.closed_roll_year;
  const lots = roll.filter((row) => row.closed_roll_year === rollYear);
  const builtIn = new Map<number, number>();
  let units = 0;
  let floors = 0;
  let condo = false;
  let residential = false;
  for (const row of lots) {
    const count = num(row.count) ?? 1;
    const year = num(row.year_property_built);
    if (year && year > 1700) builtIn.set(year, (builtIn.get(year) ?? 0) + count);
    const homes = /residential/i.test(row.use_definition ?? "");
    residential ||= homes;
    // A condo or co-op unit is its own lot and usually has no unit count, so each lot is one home.
    if (homes && /condominium|coop units segregated/i.test(row.property_class_code_definition ?? "")) {
      condo = true;
      units += count;
    } else {
      units += (num(row.number_of_units) ?? 0) * count;
    }
    floors = Math.max(floors, num(row.number_of_stories) ?? 0);
  }
  const yearBuilt = [...builtIn.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
  const knownUnits = units > 0 ? units : null;

  const found = complaints[0];
  const openIssues = num(found?.open) ?? 0;
  // A complaint becomes serious when an inspector confirms it and issues a notice of violation.
  const seriousIssues = num(found?.cited) ?? 0;
  const escalated = num(found?.escalated) ?? 0;
  const housing = num(found?.housing) ?? 0;

  const notes: BuildingNote[] = [];
  if (yearBuilt && (residential || units > 0)) notes.push(rentControlNote(yearBuilt, condo, knownUnits));
  if (escalated > 0) {
    notes.push({
      label: "Enforcement",
      value: `${plural(escalated, "open complaint")} sent to a director's hearing or the City Attorney`,
      bad: true,
    });
  }
  notes.push({
    label: "Housing complaints",
    value:
      housing === 0
        ? "None to housing inspectors in 3 years"
        : `${plural(housing, "complaint")} to housing inspectors in 3 years`,
    bad: housing > Math.max(3, units * 0.15),
  });
  if (blockFace && hundred !== null && street) {
    const total = num(evictions[0]?.total) ?? 0;
    const noFault = num(evictions[0]?.no_fault) ?? 0;
    const name = [titleCase(street).replace(/^0+(?=\d)/, ""), geo.ids.streetType && titleCase(geo.ids.streetType)]
      .filter(Boolean)
      .join(" ");
    const where = `the ${hundred} block of ${name}`;
    notes.push({
      label: "Eviction notices",
      value:
        total === 0
          ? `None filed on ${where} in 5 years`
          : `${formatNotices(total, noFault)} on ${where} in 5 years. The city publishes the block, not the building.`,
      // No-fault notices (owner move-in, Ellis Act, demolition and the like) are the ones a good tenant cannot avoid.
      bad: noFault > 0,
    });
    sources.push({ name: "Rent Board eviction notices", url: "https://data.sf.gov/Housing-and-Buildings/Eviction-Notices/5cei-gny5" });
  }
  const retrofit = softStory[0]?.status;
  if (retrofit) {
    const done = /complete/i.test(retrofit);
    notes.push({
      label: "Earthquake retrofit",
      value: done
        ? "On the city's soft-story list; the required retrofit is complete"
        : "On the city's soft-story list; the required retrofit is not recorded as complete",
      bad: !done,
    });
    sources.push({ name: "Soft-story properties", url: "https://data.sf.gov/Housing-and-Buildings/Soft-Story-Properties/beah-shgi" });
  }

  return {
    yearBuilt,
    // Condo lots record the stories of the unit, not of the building, so they say nothing reliable.
    floors: floors > 0 && !condo ? Math.round(floors) : null,
    units: knownUnits,
    // The assessor's public roll leaves owner names out.
    owner: null,
    openIssues,
    seriousIssues,
    issueLabel,
    notes,
    sources,
  };
}

function formatNotices(total: number, noFault: number): string {
  const filed = `${plural(total, "notice")} filed`;
  return noFault > 0 ? `${filed}, ${noFault} of them no-fault` : filed;
}

interface Permit {
  permit_number: string;
  permit_type?: string;
  status?: string;
  filed_date?: string;
  street_number?: string;
  street_name?: string;
  street_suffix?: string;
  block?: string;
  lot?: string;
  number_of_existing_stories?: string;
  number_of_proposed_stories?: string;
  existing_units?: string;
  proposed_units?: string;
  primary_address_flag?: string;
  location?: { coordinates: [number, number] };
}

async function construction(geo: Geo): Promise<ConstructionStats> {
  const since = daysAgo(365 * 3);
  const recent = floatingIso(since);
  // Types 1 and 2 are new construction. Type 3 covers every alteration, so ask only for the ones
  // whose story or home count differs from the existing building and keep the major ones below.
  const changesSize = [
    "number_of_proposed_stories != number_of_existing_stories",
    "proposed_units > existing_units",
    "(number_of_existing_stories IS NULL AND number_of_proposed_stories IS NOT NULL)",
    "(existing_units IS NULL AND proposed_units > 0)",
  ].join(" OR ");
  const rows = await soda<Permit>(HOST, "i98e-djp9", {
    select:
      "permit_number, permit_type, status, filed_date, street_number, street_name, street_suffix, block, lot, number_of_existing_stories, number_of_proposed_stories, existing_units, proposed_units, primary_address_flag, location",
    where: [
      `within_circle(location, ${geo.lat}, ${geo.lng}, ${CONSTRUCTION_RADIUS_M})`,
      `(filed_date >= '${recent}' OR issued_date >= '${recent}')`,
      // Dead permits, and finished work: a completed building is no longer construction, and
      // "complete" also catches old permits that were only closed out on paper recently.
      "status not in ('cancelled', 'withdrawn', 'disapproved', 'expired', 'complete')",
      `(permit_type in ('1', '2') OR (permit_type = '3' AND (${changesSize})))`,
    ].join(" AND "),
    order: "filed_date DESC",
    limit: 400,
  });

  // A permit is listed once for every street address it covers, and one building collects
  // several permits (revisions, crane and facade permits). Keep one entry per site.
  const kept: { project: Project; permit: string; site: string | null; main: boolean; primary: boolean }[] = [];
  for (const row of rows) {
    const [lng, lat] = row.location?.coordinates ?? [];
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    const distance = distanceM(geo.lat, geo.lng, lat, lng);
    if (distance > CONSTRUCTION_RADIUS_M) continue;

    // Story counts are stored as text.
    const stories = num(row.number_of_proposed_stories);
    const before = num(row.number_of_existing_stories);
    const proposedUnits = num(row.proposed_units);
    const existingUnits = num(row.existing_units);
    // Alteration permits with no existing building are follow-up permits for a building going up
    // (or a tower that keeps an old basement), so they are new buildings to a neighbour.
    const isNew = row.permit_type !== "3" || (before === null && existingUnits === null);
    const addedStories = stories !== null && before !== null ? stories - before : 0;
    const addedUnits = proposedUnits !== null ? proposedUnits - (existingUnits ?? 0) : 0;
    // A major addition adds at least one story or at least five homes; a backyard unit is not one.
    if (!isNew && addedStories < 1 && addedUnits < 5) continue;

    const units = isNew ? proposedUnits || null : addedUnits > 0 ? addedUnits : null;
    let label: string;
    if (isNew) {
      label = stories ? `New ${stories}-story building` : "New building";
      if (units) label += `, ${plural(units, "home")}`;
    } else if (addedStories >= 1) {
      label = `Addition from ${before} to ${stories} stories`;
      if (units) label += `, ${plural(units, "more home", "more homes")}`;
    } else {
      label = `${plural(addedUnits, "more home", "more homes")} in an existing building`;
    }

    const candidate = {
      project: {
        label,
        address: [row.street_number, row.street_name, row.street_suffix].filter(Boolean).join(" ") || null,
        lat,
        lng,
        stories,
        units,
        filed: row.filed_date ? row.filed_date.slice(0, 10) : null,
        status: row.status ?? null,
        distanceM: Math.round(distance),
      },
      permit: row.permit_number,
      site: row.block && row.lot ? `${row.block}-${row.lot}` : null,
      main: row.permit_type !== "3",
      primary: row.primary_address_flag === "Y",
    };
    const index = kept.findIndex(
      (other) => other.permit === candidate.permit || (other.site !== null && other.site === candidate.site),
    );
    if (index === -1) {
      kept.push(candidate);
      continue;
    }
    // Rows arrive newest first. Replace the kept one for the new-building permit itself over a
    // follow-up, then for a taller proposal, then for the same permit's primary address.
    const other = kept[index];
    const height = stories ?? 0;
    const otherHeight = other.project.stories ?? 0;
    const better =
      candidate.main !== other.main
        ? candidate.main
        : height !== otherHeight
          ? height > otherHeight
          : other.permit === candidate.permit && candidate.primary && !other.primary;
    if (better) kept[index] = candidate;
  }

  return {
    radiusM: CONSTRUCTION_RADIUS_M,
    sinceLabel: `filed or permitted since ${monthYear(since)}`,
    projects: kept.map((entry) => entry.project).sort((a, b) => a.distanceM - b.distanceM),
    source: {
      name: "DBI building permits",
      url: "https://data.sf.gov/Housing-and-Buildings/Building-Permits/i98e-djp9",
    },
  };
}

export const sf: CityAdapter = { id: "sf", enrich, crime, noise, building, construction };
