// Builds data/census.json: rent by number of bedrooms and a few housing facts for each ZIP code.
//
//   node scripts/fetch-census.mjs
//
// It covers the ZIP codes already in data/rent.json (run scripts/fetch-rent.mjs first) and
// reads two public sources, neither of which needs a key.
//
// 1. The American Community Survey five-year estimates (US Census Bureau), by ZIP Code
//    Tabulation Area, from the table-based summary files on www2.census.gov. The script
//    uses the newest release it finds; a release comes out once a year. These are medians
//    of what every renter household pays (rent plus utilities), averaged over five years,
//    so they sit well below today's asking rents, most of all where tenants stay for a
//    long time. Use them for the ratio between sizes, not as a price. Each figure comes
//    from a sample and can be off by a few hundred dollars in a small ZIP code. The survey
//    does not publish a median above a ceiling ($3,500 for rent, $250,000 for income):
//    such a figure is stored as the ceiling and named in the ZIP code's `topCoded`, and it
//    means "at least this much". A figure the survey could not estimate, or one below its
//    floor, is null. A ZIP code with no tabulation area (a single building, say) is left out.
//
// 2. Small Area Fair Market Rents (US Department of Housing and Urban Development): HUD's
//    estimate of the 40th percentile rent plus utilities paid by people who moved recently,
//    by ZIP code and bedroom count, for a fiscal year that starts on October 1. HUD caps
//    the two-bedroom figure at 150% of the figure for the whole metropolitan area, so the
//    most expensive ZIP codes in a city all show the same numbers. HUD's keyless map service
//    is refreshed late and can hold last fiscal year's figures. With a free token in
//    HUD_API_TOKEN (https://www.huduser.gov/hudapi/public/register) the script asks HUD's
//    API for the current fiscal year instead.
//
// Both sources are in the public domain; credit the Census Bureau and HUD where shown.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

const HEADERS = { "User-Agent": "stoop/0.1 (address report)" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ACS_ROOT = "https://www2.census.gov/programs-surveys/acs/summary_file";
// B25031: median gross rent by bedrooms (its first column is table B25064, the median for
// all sizes). B25003: owners and renters. B25004: vacant homes by reason. B19013: median
// household income. B25070: rent as a share of household income.
const ACS_TABLES = ["B25031", "B25003", "B25004", "B19013", "B25070"];
/** The margin the survey prints beside a median that fell outside its published range. */
const OUTSIDE_RANGE = -333333333;

const HUD_TABLE =
  "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/HUD_PDR_Small_Area_Fair_Market_Rents/FeatureServer/1/query";
const HUD_ITEM = "https://www.arcgis.com/sharing/rest/content/items/6458c67bad2a4cc7aa97514ef7ba8a0e?f=json";
const HUD_API = "https://www.huduser.gov/hudapi/public/fmr/data";
const HUD_PAGE = "https://www.huduser.gov/portal/datasets/fmr/smallarea/index.html";

const CITY_NAMES = {
  nyc: "New York",
  sf: "San Francisco",
  chicago: "Chicago",
  boston: "Boston",
  philly: "Philadelphia",
  pittsburgh: "Pittsburgh",
};

const rentFile = JSON.parse(await readFile(new URL("../data/rent.json", import.meta.url), "utf8"));
const zipCodes = Object.keys(rentFile.zips);
const wanted = new Set(zipCodes);

// ---- American Community Survey

function acsUrl(year, table) {
  return `${ACS_ROOT}/${year}/table-based-SF/data/5YRData/acsdt5y${year}-${table.toLowerCase()}.dat`;
}

/** The newest five-year release on the Census file server, as its last year. */
async function newestRelease() {
  const thisYear = new Date().getUTCFullYear();
  for (let year = thisYear; year > thisYear - 5; year--) {
    const response = await fetch(acsUrl(year, ACS_TABLES[0]), { method: "HEAD", headers: HEADERS });
    if (response.ok) return year;
    await sleep(300);
  }
  throw new Error("No American Community Survey five-year release found on www2.census.gov.");
}

/** Stream one table (a row for every area in the country) and keep the wanted ZIP codes. */
async function readTable(year, table) {
  const url = acsUrl(year, table);
  const response = await fetch(url, { headers: HEADERS });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const lines = createInterface({ input: Readable.fromWeb(response.body), crlfDelay: Infinity });
  const rows = new Map();
  let header = null;
  for await (const line of lines) {
    if (!header) {
      header = line.split("|");
      continue;
    }
    // ZIP Code Tabulation Areas are summary level 860, for example "860Z200US10012".
    const zip = /^860\w*US(\d{5})\|/.exec(line)?.[1];
    if (!zip || !wanted.has(zip)) continue;
    const cells = line.split("|");
    rows.set(zip, Object.fromEntries(header.map((name, index) => [name, Number(cells[index])])));
  }
  return rows;
}

/** A count of homes or households, or null when the survey has none for this row. */
function count(row, column) {
  const value = row?.[column];
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * A median in dollars. Above its ceiling the survey prints the ceiling plus one (3501 for
 * "3,500+") and below its floor the floor minus one (99 for "100-"), each beside a
 * margin of -333333333. Any other negative number means "no estimate".
 */
function median(row, table, column) {
  const estimate = row?.[`${table}_E${column}`];
  if (!Number.isFinite(estimate) || estimate < 0) return { value: null, topCoded: false };
  if (row[`${table}_M${column}`] !== OUTSIDE_RANGE) return { value: estimate, topCoded: false };
  return estimate % 100 === 1 ? { value: estimate - 1, topCoded: true } : { value: null, topCoded: false };
}

function share(part, whole) {
  return part === null || !whole ? null : Math.round((part / whole) * 1000) / 1000;
}

const release = await newestRelease();
const releaseName = `American Community Survey ${release - 4} to ${release} five-year estimates`;
console.log(`Reading the ${releaseName}…`);
const acs = {};
for (const table of ACS_TABLES) {
  console.log(`  table ${table}`);
  acs[table] = await readTable(release, table);
  await sleep(500);
}

const zips = {};
for (const zip of zipCodes) {
  const rent = acs.B25031.get(zip);
  const tenure = acs.B25003.get(zip);
  const vacant = acs.B25004.get(zip);
  const burden = acs.B25070.get(zip);
  if (!rent && !tenure) continue;

  const rentAll = median(rent, "B25031", "001");
  // Studio, one, two, and three bedrooms, then four or more: the four-bedroom median, or
  // the median for five or more where the survey has no four-bedroom figure.
  const fourBedrooms = median(rent, "B25031", "006");
  const byBedroom = [
    ...["002", "003", "004", "005"].map((column) => median(rent, "B25031", column)),
    fourBedrooms.value === null ? median(rent, "B25031", "007") : fourBedrooms,
  ];
  const income = median(acs.B19013.get(zip), "B19013", "001");

  // The Census Bureau's rental vacancy rate: homes for rent, over every rented or
  // rentable home (occupied by renters, for rent, or rented and not yet moved into).
  const renters = count(tenure, "B25003_E003");
  const forRent = count(vacant, "B25004_E002");
  const rentedEmpty = count(vacant, "B25004_E003");
  const rentable = renters === null || forRent === null || rentedEmpty === null ? null : renters + forRent + rentedEmpty;

  // Renter households paying 30% or more of their income, among those with a known share.
  const over30 = ["B25070_E007", "B25070_E008", "B25070_E009", "B25070_E010"].map((column) => count(burden, column));
  const burdened = over30.includes(null) ? null : over30.reduce((sum, value) => sum + value, 0);
  const renterHouseholds = count(burden, "B25070_E001");
  const shareUnknown = count(burden, "B25070_E011");
  const shareKnown = renterHouseholds === null || shareUnknown === null ? null : renterHouseholds - shareUnknown;

  const topCodedBedrooms = byBedroom.flatMap((figure, index) => (figure.topCoded ? [index] : []));
  const topCoded = {
    ...(rentAll.topCoded && { rentAll: true }),
    ...(topCodedBedrooms.length > 0 && { rentByBedroom: topCodedBedrooms }),
    ...(income.topCoded && { medianIncome: true }),
  };

  zips[zip] = {
    rentAll: rentAll.value,
    rentByBedroom: byBedroom.map((figure) => figure.value),
    vacancyRate: share(forRent, rentable),
    renterShare: share(renters, count(tenure, "B25003_E001")),
    medianIncome: income.value,
    rentBurdenedShare: share(burdened, shareKnown),
    ...(Object.keys(topCoded).length > 0 && { topCoded }),
  };
}

// Refuse to replace the file with a download that went wrong: nearly every ZIP code in
// these cities has a tabulation area, and most have a one-bedroom median.
const found = Object.values(zips);
const withRent = found.filter((entry) => entry.rentAll !== null).length;
const withOneBedroom = found.filter((entry) => entry.rentByBedroom[1] !== null).length;
if (withRent < zipCodes.length * 0.8 || withOneBedroom < zipCodes.length * 0.6) {
  throw new Error(
    `Only ${withRent} of ${zipCodes.length} ZIP codes have a median rent, and ${withOneBedroom} a one-bedroom median. Left data/census.json as it was.`,
  );
}

// ---- HUD Small Area Fair Market Rents

async function getJson(url, headers = HEADERS) {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const body = await response.json();
  // ArcGIS reports a failed query inside a 200 response.
  if (body.error) throw new Error(`${url} returned ${JSON.stringify(body.error)}`);
  return body;
}

/** Five whole-dollar rents (studio to four bedrooms), or null when any is missing. */
function hudRents(values) {
  const rents = values.map((value) => Math.round(Number(value)));
  return rents.every((value) => value > 0) ? rents : null;
}

/** HUD's keyless map service: its rents, their fiscal year, and the rent areas they sit in. */
async function hudFromMapService() {
  const rents = {};
  const areas = new Set();
  for (let i = 0; i < zipCodes.length; i += 100) {
    const query = new URLSearchParams({
      where: `ID IN (${zipCodes.slice(i, i + 100).map((zip) => `'${zip}'`).join(",")})`,
      outFields: "ID,HUD_CODE,SAFMR_0BR,SAFMR_1BR,SAFMR_2BR,SAFMR_3BR,SAFMR_4BR",
      f: "json",
    });
    const data = await getJson(`${HUD_TABLE}?${query}`);
    for (const { attributes: a } of data.features ?? []) {
      areas.add(a.HUD_CODE);
      const row = hudRents([a.SAFMR_0BR, a.SAFMR_1BR, a.SAFMR_2BR, a.SAFMR_3BR, a.SAFMR_4BR]);
      if (!row) continue;
      // A ZIP code that straddles two rent areas has a row for each, with the same rents.
      if (rents[a.ID] && rents[a.ID].join() !== row.join()) {
        console.warn(`Warning: HUD lists two different sets of rents for ${a.ID}; kept the first.`);
      }
      rents[a.ID] ??= row;
    }
    await sleep(500);
  }
  const item = await getJson(HUD_ITEM);
  const fiscalYear = Number(/Fiscal Year\s*(\d{4})/i.exec(item.description ?? "")?.[1]) || null;
  return { rents, fiscalYear, areas: [...areas], url: HUD_TABLE.replace(/\/1\/query$/, "") };
}

/**
 * HUD's API, which needs a token: the same rents for the fiscal year in progress. It lists
 * rents by ZIP code only for the metropolitan areas where HUD requires them (of Stoop's
 * cities: Chicago, Philadelphia, and Pittsburgh). For the others it gives one figure for the
 * whole area, which is skipped, so their ZIP codes keep the map service's figures.
 */
async function hudFromApi(token, areas) {
  const now = new Date();
  const fiscalYear = now.getUTCFullYear() + (now.getUTCMonth() >= 9 ? 1 : 0);
  const rents = {};
  for (const area of areas) {
    const body = await getJson(`${HUD_API}/${area}?year=${fiscalYear}`, { ...HEADERS, Authorization: `Bearer ${token}` });
    const rows = body.data?.basicdata;
    if (!Array.isArray(rows)) {
      console.log(`  HUD's API has no ZIP code rents for ${body.data?.metro_name ?? area}; kept the map service's.`);
      await sleep(500);
      continue;
    }
    for (const row of rows) {
      if (!wanted.has(row.zip_code)) continue;
      const values = hudRents([row.Efficiency, row["One-Bedroom"], row["Two-Bedroom"], row["Three-Bedroom"], row["Four-Bedroom"]]);
      if (values) rents[row.zip_code] ??= values;
    }
    await sleep(500);
  }
  return { rents, fiscalYear, url: HUD_PAGE };
}

console.log("Reading HUD Small Area Fair Market Rents…");
let hud = await hudFromMapService();
const token = process.env.HUD_API_TOKEN;
if (!token) {
  console.log(
    `  HUD_API_TOKEN is not set: skipped HUD's API for the current fiscal year, and used HUD's keyless map service (fiscal year ${hud.fiscalYear ?? "unknown"}).`,
  );
} else {
  try {
    const fromApi = await hudFromApi(token, hud.areas);
    // Where the API has a ZIP code, its figure replaces the map service's and carries its own year.
    for (const [zip, rents] of Object.entries(fromApi.rents)) {
      hud.rents[zip] = rents;
      if (zips[zip]) zips[zip].hudYear = fromApi.fiscalYear;
    }
    console.log(
      `  HUD's API gave fiscal year ${fromApi.fiscalYear} for ${Object.keys(fromApi.rents).length} ZIP codes; the rest are fiscal year ${hud.fiscalYear ?? "unknown"}.`,
    );
  } catch (error) {
    console.warn(`Warning: ${error.message}. Kept the keyless map service's figures (fiscal year ${hud.fiscalYear ?? "unknown"}).`);
  }
}
if (Object.keys(hud.rents).length < zipCodes.length * 0.8) {
  throw new Error(`HUD returned rents for only ${Object.keys(hud.rents).length} of ${zipCodes.length} ZIP codes. Left data/census.json as it was.`);
}
for (const [zip, entry] of Object.entries(zips)) {
  if (hud.rents[zip]) entry.hud = hud.rents[zip];
}

// ---- Write the file and say what is in it

const out = {
  updated: new Date().toISOString().slice(0, 10),
  source: {
    name: "US Census Bureau, American Community Survey five-year estimates",
    url: `${ACS_ROOT}/${release}/table-based-SF/`,
    release: `${release - 4}-${release}`,
  },
  hudSource: {
    name: "US Department of Housing and Urban Development, Small Area Fair Market Rents",
    url: hud.url,
    fiscalYear: hud.fiscalYear,
  },
  zips,
};
await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(new URL("../data/census.json", import.meta.url), JSON.stringify(out));

console.log(`Wrote data/census.json: ${found.length} of ${zipCodes.length} ZIP codes, ${releaseName}; HUD fiscal year ${hud.fiscalYear ?? "unknown"}.`);
console.log("ZIP codes with a median rent for a studio, one, two, three, and four or more bedrooms (and how many of those are at the survey's ceiling):");
for (const [id, name] of Object.entries(CITY_NAMES)) {
  const inCity = zipCodes.filter((zip) => rentFile.zips[zip].city === id);
  const entries = inCity.flatMap((zip) => (zips[zip] ? [zips[zip]] : []));
  const sizes = [0, 1, 2, 3, 4].map((bedrooms) => {
    const have = entries.filter((entry) => entry.rentByBedroom[bedrooms] !== null).length;
    const capped = entries.filter((entry) => entry.topCoded?.rentByBedroom?.includes(bedrooms)).length;
    return capped ? `${have} (${capped})` : `${have}`;
  });
  console.log(`  ${name}: ${entries.length} of ${inCity.length} ZIP codes in the survey; ${sizes.join(", ")}`);
}
