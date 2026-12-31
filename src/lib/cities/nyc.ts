// New York City adapter. Every dataset here is on NYC Open Data (Socrata) and needs no key.
//
//   5uac-w243  NYPD Complaint Data Current (Year To Date)   crime this year, updated quarterly
//   qgea-i56i  NYPD Complaint Data Historic                 crime in earlier years
//   erm2-nwe9  311 Service Requests                         noise and heat complaints
//   64uk-42ks  PLUTO                                        year built, floors, units, owner by tax lot
//   wvxf-dwi5  HPD Housing Maintenance Code Violations      open violations by tax lot
//   6z8x-wfk4  Evictions                                    evictions carried out by city marshals
//   wz6d-d3jb  Bedbug Reporting                             owners' yearly bedbug filings
//   tesw-yqqr  Multiple Dwelling Registrations              HPD registration for a building
//   feu5-w2e2  Registration Contacts                        managing agent and owner on that registration
//   p937-wjvj  Rodent Inspection                            Health Department rat inspections by tax lot
//   rbx6-tga4  DOB NOW: Build - Approved Permits            sidewalk sheds (scaffolding)
//   w9ak-ipjd  DOB NOW: Build - Job Application Filings     new buildings
//
// Tax lots are identified by BBL (borough, block, lot), which NYC's GeoSearch returns for an address.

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
import { HOURS, getJson, memo, soda, sqlString } from "../sources/http";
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

const HOST = "data.cityofnewyork.us";
const CRIME_RADIUS_M = 400;
const NOISE_RADIUS_M = 200;
const CONSTRUCTION_RADIUS_M = 250;

interface GeoSearchResponse {
  features: {
    geometry: { coordinates: [number, number] };
    properties: {
      neighbourhood?: string;
      borough?: string;
      addendum?: { pad?: { bbl?: string; bin?: string } };
    };
  }[];
}

async function enrich(geo: Geo): Promise<Geo> {
  try {
    const url = `https://geosearch.planninglabs.nyc/v2/search?size=1&text=${encodeURIComponent(geo.label)}`;
    const result = await getJson<GeoSearchResponse>(url, { timeoutMs: 15_000 });
    const feature = result.features[0];
    if (!feature) return geo;
    const [lng, lat] = feature.geometry.coordinates;
    // Only trust the match when it is the same place the geocoder found.
    if (distanceM(geo.lat, geo.lng, lat, lng) > 200) return geo;
    const pad = feature.properties.addendum?.pad;
    const ids = { ...geo.ids };
    if (pad?.bbl) ids.bbl = pad.bbl;
    if (pad?.bin) ids.bin = pad.bin;
    if (feature.properties.borough) ids.borough = feature.properties.borough;
    return { ...geo, ids, neighborhood: feature.properties.neighbourhood ?? geo.neighborhood };
  } catch {
    // The report still works without a tax lot; only the building topic needs it.
    return geo;
  }
}

async function crime(geo: Geo, radiusM: number = CRIME_RADIUS_M): Promise<CrimeStats> {
  const source = {
    name: "NYPD complaint data",
    url: "https://data.cityofnewyork.us/Public-Safety/NYPD-Complaint-Data-Current-Year-To-Date-/5uac-w243",
  };
  // The year-to-date file is refreshed quarterly, so anchor the period on its newest record.
  const [latest] = await memo("nyc:crime:latest", 12 * HOURS, () =>
    soda<{ latest: string }>(HOST, "5uac-w243", { select: "max(cmplnt_fr_dt) as latest" }),
  );
  const end = new Date(`${latest.latest.slice(0, 10)}T00:00:00Z`);
  let start = new Date(Date.UTC(end.getUTCFullYear(), 0, 1));
  let dataset = "5uac-w243";
  let periodEnd = end;
  // Early in a year the file holds too little to compare, so use the last full year instead.
  if (daysBetween(start, end) < 90) {
    start = new Date(Date.UTC(end.getUTCFullYear() - 1, 0, 1));
    periodEnd = new Date(Date.UTC(end.getUTCFullYear() - 1, 11, 31));
    dataset = "qgea-i56i";
  }
  const range = (from: Date, to: Date) =>
    `cmplnt_fr_dt between '${floatingIso(from)}' and '${floatingIso(to).slice(0, 10)}T23:59:59'`;
  const near = `within_circle(lat_lon, ${geo.lat}, ${geo.lng}, ${radiusM})`;
  const previousStart = new Date(Date.UTC(start.getUTCFullYear() - 1, start.getUTCMonth(), start.getUTCDate()));
  const previousEnd = new Date(
    Date.UTC(periodEnd.getUTCFullYear() - 1, periodEnd.getUTCMonth(), periodEnd.getUTCDate()),
  );

  const [categories, city, previous] = await Promise.all([
    soda<{ ofns_desc?: string; count: string }>(HOST, dataset, {
      select: "ofns_desc, count(*) as count",
      where: `${near} AND ${range(start, periodEnd)}`,
      group: "ofns_desc",
      order: "count DESC",
      limit: 200,
    }),
    // The city-wide total is the same for every address, so it is fetched once and reused.
    memo(`nyc:crime:city:${dataset}:${floatingIso(start)}:${floatingIso(periodEnd)}`, 12 * HOURS, () =>
      soda<{ count: string }>(HOST, dataset, { select: "count(*) as count", where: range(start, periodEnd) }),
    ),
    soda<{ count: string }>(HOST, "qgea-i56i", {
      select: "count(*) as count",
      where: `${near} AND ${range(previousStart, previousEnd)}`,
    }),
  ]);

  const nearby = categories.reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
  return {
    radiusM: radiusM,
    periodLabel: periodLabel(start, periodEnd),
    periodDays: daysBetween(start, periodEnd),
    nearby,
    nearbyPrevious: num(previous[0]?.count),
    cityTotal: num(city[0]?.count) ?? 0,
    categories: categories
      .filter((row) => row.ofns_desc && row.ofns_desc !== "(null)")
      .slice(0, 5)
      .map((row) => ({ label: titleCase(row.ofns_desc!), count: num(row.count) ?? 0 })),
    source,
  };
}

async function noise(geo: Geo): Promise<NoiseStats> {
  // Start the window at midnight so every report in a day asks the same question.
  const end = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const start = daysAgo(365, end);
  const period = `complaint_type like 'Noise%' AND created_date >= '${floatingIso(start)}'`;
  const [categories, city] = await Promise.all([
    soda<{ complaint_type: string; count: string }>(HOST, "erm2-nwe9", {
      select: "complaint_type, count(*) as count",
      where: `${period} AND within_circle(location, ${geo.lat}, ${geo.lng}, ${NOISE_RADIUS_M})`,
      group: "complaint_type",
      order: "count DESC",
    }),
    memo(`nyc:noise:city:${floatingIso(start)}`, 12 * HOURS, () =>
      soda<{ count: string }>(HOST, "erm2-nwe9", { select: "count(*) as count", where: period }),
    ),
  ]);
  const label = (type: string) => {
    const detail = type.replace(/^Noise\s*-?\s*/, "").trim();
    return detail ? detail : "General";
  };
  return {
    radiusM: NOISE_RADIUS_M,
    periodLabel: "the last 12 months",
    periodDays: 365,
    nearby: categories.reduce((sum, row) => sum + (num(row.count) ?? 0), 0),
    cityTotal: num(city[0]?.count) ?? 0,
    categories: categories.slice(0, 5).map((row) => ({ label: label(row.complaint_type), count: num(row.count) ?? 0 })),
    source: {
      name: "NYC 311 service requests",
      url: "https://data.cityofnewyork.us/Social-Services/311-Service-Requests-from-2010-to-Present/erm2-nwe9",
    },
  };
}

/** The management company or agent on the building's HPD registration, if it has one. */
async function managingAgent(bbl: string): Promise<string | null> {
  const [registration] = await soda<{ registrationid: string }>(HOST, "tesw-yqqr", {
    select: "registrationid",
    where: `boroid = ${Number(bbl[0])} AND block = ${Number(bbl.slice(1, 6))} AND lot = ${Number(bbl.slice(6))}`,
    order: "lastregistrationdate DESC",
    limit: 1,
  });
  if (!registration) return null;
  const contacts = await soda<{ type: string; corporationname?: string; firstname?: string; lastname?: string }>(
    HOST,
    "feu5-w2e2",
    {
      select: "type, corporationname, firstname, lastname",
      where: `registrationid = ${Number(registration.registrationid)} AND type in ('Agent', 'CorporateOwner')`,
    },
  );
  const agent = contacts.find((c) => c.type === "Agent") ?? contacts[0];
  if (!agent) return null;
  const name = agent.corporationname || [agent.firstname, agent.lastname].filter(Boolean).join(" ");
  return name ? titleCase(name) : null;
}

async function building(geo: Geo): Promise<BuildingFacts> {
  const sources = [
    { name: "NYC PLUTO tax lot data", url: "https://data.cityofnewyork.us/City-Government/Primary-Land-Use-Tax-Lot-Output-PLUTO-/64uk-42ks" },
    { name: "HPD housing violations", url: "https://data.cityofnewyork.us/Housing-Development/Housing-Maintenance-Code-Violations/wvxf-dwi5" },
    { name: "NYC 311", url: "https://data.cityofnewyork.us/Social-Services/311-Service-Requests-from-2010-to-Present/erm2-nwe9" },
    { name: "Marshal evictions", url: "https://data.cityofnewyork.us/City-Government/Evictions/6z8x-wfk4" },
    { name: "HPD bedbug filings", url: "https://data.cityofnewyork.us/Housing-Development/Bedbug-Reporting/wz6d-d3jb" },
    { name: "Health Department rodent inspections", url: "https://data.cityofnewyork.us/Health/Rodent-Inspection/p937-wjvj" },
  ];
  const bbl = geo.ids.bbl;
  if (!bbl || !/^\d{10}$/.test(bbl)) {
    return {
      yearBuilt: null,
      floors: null,
      units: null,
      owner: null,
      openIssues: null,
      seriousIssues: null,
      issueLabel: "open housing violations",
      notes: [{ label: "Tax lot", value: "This address could not be matched to a city tax lot, so building records are missing." }],
      sources,
    };
  }
  const bin = geo.ids.bin && /^\d{7}$/.test(geo.ids.bin) ? geo.ids.bin : null;
  const threeYearsAgo = floatingIso(daysAgo(365 * 3));
  const today = floatingIso(new Date());

  const [lots, violations, complaints, evictions, bedbugs, sheds, agent, ratChecks] = await Promise.all([
    soda<{ yearbuilt?: string; numfloors?: string; unitsres?: string; ownername?: string }>(HOST, "64uk-42ks", {
      select: "yearbuilt, numfloors, unitsres, ownername",
      where: `bbl = ${bbl}`,
      limit: 1,
    }),
    soda<{ class: string; count: string }>(HOST, "wvxf-dwi5", {
      select: "class, count(*) as count",
      where: `bbl = '${bbl}' AND violationstatus = 'Open'`,
      group: "class",
    }),
    // What tenants reported to 311 about the building. These are reports, not inspector findings.
    soda<{ complaint_type: string; count: string }>(HOST, "erm2-nwe9", {
      select: "complaint_type, count(*) as count",
      where: `bbl = '${bbl}' AND agency = 'HPD' AND created_date >= '${threeYearsAgo}'`,
      group: "complaint_type",
      order: "count DESC",
      limit: 20,
    }),
    soda<{ count: string }>(HOST, "6z8x-wfk4", {
      select: "count(*) as count",
      where: `bbl = '${bbl}' AND residential_commercial_ind = 'Residential' AND executed_date >= '${threeYearsAgo}'`,
    }),
    // Owners file once a year how many homes had bedbugs; take the newest filing.
    soda<{ infested_dwelling_unit_count?: string; filling_period_end_date?: string }>(HOST, "wz6d-d3jb", {
      select: "infested_dwelling_unit_count, filling_period_end_date",
      where: `bbl = '${bbl}'`,
      order: "filing_date DESC",
      limit: 1,
    }),
    bin
      ? soda<{ first: string; count: string }>(HOST, "rbx6-tga4", {
          select: "min(issued_date) as first, count(*) as count",
          where: `bin = '${sqlString(bin)}' AND work_type = 'Sidewalk Shed' AND expired_date >= '${today}'`,
        })
      : Promise.resolve([]),
    managingAgent(bbl).catch(() => null),
    // Inspections of the lot for rats. Baiting visits are treatments, not findings, so only
    // inspections count. A few rows carry dates years in the future; those are left out.
    soda<{ result?: string; count: string }>(HOST, "p937-wjvj", {
      select: "result, count(*) as count",
      where:
        `bbl = '${bbl}' AND inspection_type in ('Initial', 'Compliance') ` +
        `AND inspection_date >= '${threeYearsAgo}' AND inspection_date <= '${today}'`,
      group: "result",
    }).catch(() => []),
  ]);

  const lot = lots[0];
  const byClass = new Map(violations.map((row) => [row.class, num(row.count) ?? 0]));
  const openIssues = [...byClass.values()].reduce((sum, n) => sum + n, 0);
  // HPD class A is non-hazardous, B hazardous and C immediately hazardous.
  const classA = byClass.get("A") ?? 0;
  const classB = byClass.get("B") ?? 0;
  const classC = byClass.get("C") ?? 0;
  const units = num(lot?.unitsres);
  const heatCount = num(complaints.find((row) => row.complaint_type === "HEAT/HOT WATER")?.count) ?? 0;
  const complaintTotal = complaints.reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
  const evictionCount = num(evictions[0]?.count) ?? 0;

  const notes: BuildingNote[] = [];
  if (openIssues > 0) {
    notes.push({
      label: "By severity",
      value: `${classC} immediately hazardous, ${classB} hazardous, ${classA} non-hazardous`,
      bad: classC > 0,
    });
  }
  notes.push({
    label: "Heat and hot water",
    value: heatCount === 0 ? "No complaints in 3 years" : `${plural(heatCount, "complaint")} in 3 years`,
    bad: heatCount > Math.max(3, (units ?? 0) * 0.15),
  });
  if (complaintTotal > 0) {
    const top = complaints
      .filter((row) => row.complaint_type !== "HEAT/HOT WATER")
      .slice(0, 3)
      .map((row) => `${row.complaint_type.toLowerCase().replace("/", " or ")} ${num(row.count) ?? 0}`);
    notes.push({
      label: "Tenant complaints to 311",
      value: `${plural(complaintTotal, "report")} in 3 years${top.length ? `, led by ${top.join(", ")}` : ""}. Reported by residents, not confirmed by inspectors.`,
    });
  }
  notes.push({
    label: "Evictions",
    value: evictionCount === 0 ? "None carried out in 3 years" : `${evictionCount} carried out by marshals in 3 years`,
    bad: evictionCount > Math.max(1, (units ?? 0) * 0.05),
  });
  const bedbug = bedbugs[0];
  if (bedbug) {
    const infested = num(bedbug.infested_dwelling_unit_count) ?? 0;
    const through = bedbug.filling_period_end_date ? ` in the year to ${monthYear(new Date(bedbug.filling_period_end_date))}` : "";
    notes.push({
      label: "Bedbugs",
      value: infested === 0 ? `No homes reported infested${through}` : `${plural(infested, "home")} reported infested${through}`,
      bad: infested > 0,
    });
  }
  const inspections = ratChecks.reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
  if (inspections > 0) {
    const withRats = ratChecks
      .filter((row) => /rat activity/i.test(row.result ?? ""))
      .reduce((sum, row) => sum + (num(row.count) ?? 0), 0);
    notes.push({
      label: "Rats",
      value:
        withRats === 0
          ? `No rat activity in ${plural(inspections, "city inspection")} in 3 years`
          : `Rat activity found in ${withRats} of ${plural(inspections, "city inspection")} in 3 years`,
      bad: withRats > 0,
    });
  }
  const shed = sheds[0];
  if (shed && (num(shed.count) ?? 0) > 0 && shed.first) {
    notes.push({
      label: "Scaffolding",
      value: `Sidewalk shed permit active, first issued ${monthYear(new Date(shed.first))}`,
      bad: true,
    });
    sources.push({ name: "DOB approved permits", url: "https://data.cityofnewyork.us/Housing-Development/DOB-NOW-Build-Approved-Permits/rbx6-tga4" });
  } else if (bin) {
    notes.push({ label: "Scaffolding", value: "No active sidewalk shed permit" });
  }
  if (agent) notes.push({ label: "Managed by", value: agent });

  const floors = num(lot?.numfloors);
  const yearBuilt = num(lot?.yearbuilt);
  return {
    yearBuilt: yearBuilt && yearBuilt > 1700 ? yearBuilt : null,
    floors: floors && floors > 0 ? Math.round(floors) : null,
    units: units && units > 0 ? units : null,
    owner: lot?.ownername ? titleCase(lot.ownername) : null,
    openIssues,
    seriousIssues: classB + classC,
    issueLabel: "open housing violations",
    notes,
    sources,
  };
}

interface Filing {
  job_filing_number: string;
  filing_status?: string;
  house_no?: string;
  street_name?: string;
  proposed_no_of_stories?: string;
  proposed_dwelling_units?: string;
  filing_date?: string;
  latitude?: string;
  longitude?: string;
}

async function construction(geo: Geo): Promise<ConstructionStats> {
  const since = daysAgo(365 * 3);
  const box = boxAround(geo.lat, geo.lng, CONSTRUCTION_RADIUS_M);
  // Coordinates are stored as text in this dataset, so compare them as numbers inside a box
  // and measure the true distance afterwards.
  const rows = await soda<Filing>(HOST, "w9ak-ipjd", {
    select:
      "job_filing_number, filing_status, house_no, street_name, proposed_no_of_stories, proposed_dwelling_units, filing_date, latitude, longitude",
    where: [
      "job_type = 'New Building'",
      `filing_date >= '${floatingIso(since)}'`,
      `latitude::number between ${box.south} and ${box.north}`,
      `longitude::number between ${box.west} and ${box.east}`,
      "filing_status not like '%Withdrawn%'",
    ].join(" AND "),
    order: "filing_date DESC",
    limit: 400,
  });

  // One building produces several filings (M01234567-I1, -S1, ...). Keep one per job.
  const byJob = new Map<string, Project>();
  for (const row of rows) {
    const lat = num(row.latitude);
    const lng = num(row.longitude);
    if (lat === null || lng === null) continue;
    const distance = distanceM(geo.lat, geo.lng, lat, lng);
    if (distance > CONSTRUCTION_RADIUS_M) continue;
    const job = row.job_filing_number.split("-")[0];
    const stories = num(row.proposed_no_of_stories);
    const units = num(row.proposed_dwelling_units);
    const existing = byJob.get(job);
    if (existing && (existing.stories ?? 0) >= (stories ?? 0)) continue;
    const address = [row.house_no, row.street_name && titleCase(row.street_name)].filter(Boolean).join(" ") || null;
    const parts = [stories ? `New ${stories}-story building` : "New building"];
    if (units) parts.push(plural(units, "home"));
    byJob.set(job, {
      label: parts.join(", "),
      address,
      lat,
      lng,
      stories,
      units,
      filed: row.filing_date ? row.filing_date.slice(0, 10) : null,
      status: row.filing_status ?? null,
      distanceM: Math.round(distance),
    });
  }

  return {
    radiusM: CONSTRUCTION_RADIUS_M,
    sinceLabel: `filed since ${monthYear(since)}`,
    projects: [...byJob.values()].sort((a, b) => a.distanceM - b.distanceM),
    source: {
      name: "DOB job application filings",
      url: "https://data.cityofnewyork.us/Housing-Development/DOB-NOW-Build-Job-Application-Filings/w9ak-ipjd",
    },
  };
}

export const nyc: CityAdapter = { id: "nyc", enrich, crime, noise, building, construction };
