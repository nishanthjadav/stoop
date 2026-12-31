// Builds data/rent.json from Zillow's public research files.
//
//   node scripts/fetch-rent.mjs
//
// Zillow publishes a typical asking rent (ZORI) and typical home value (ZHVI) for each ZIP
// code and city, monthly. The full files cover the whole country (about 145 MB together),
// so this script keeps only the ZIP codes in Stoop's cities and the last six years.
// Re-run it once a month to pick up new figures. Zillow asks for attribution when the
// data is shown; the report credits it.
//
// For the "Where to live" page it also records, for each ZIP code, a point inside it, its
// 2020 population and land area (US Census) and the name of the neighbourhood at that point.
// Names are looked up once and reused on later runs.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

const BASE = "https://files.zillowstatic.com/research/public_csvs";
const FILES = {
  zipRent: `${BASE}/zori/Zip_zori_uc_sfrcondomfr_sm_month.csv`,
  zipValue: `${BASE}/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv`,
  cityRent: `${BASE}/zori/City_zori_uc_sfrcondomfr_sm_month.csv`,
  cityValue: `${BASE}/zhvi/City_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv`,
};

// Zillow's city name and state for each Stoop city.
const CITIES = [
  { id: "nyc", city: "New York", state: "NY" },
  { id: "sf", city: "San Francisco", state: "CA" },
  { id: "chicago", city: "Chicago", state: "IL" },
  { id: "boston", city: "Boston", state: "MA" },
  { id: "philly", city: "Philadelphia", state: "PA" },
  { id: "pittsburgh", city: "Pittsburgh", state: "PA" },
];
const MONTHS_KEPT = 72;

/** Split one CSV line, honouring double-quoted fields that contain commas. */
function splitCsv(line) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cell);
      cell = "";
    } else cell += ch;
  }
  cells.push(cell);
  return cells;
}

/** Stream a CSV and call `onRow(record, monthColumns)` for each data row. */
async function eachRow(url, onRow) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const lines = createInterface({ input: Readable.fromWeb(response.body), crlfDelay: Infinity });
  let header = null;
  let monthIndexes = [];
  for await (const line of lines) {
    if (!line) continue;
    const cells = splitCsv(line);
    if (!header) {
      header = cells;
      monthIndexes = header
        .map((name, index) => (/^\d{4}-\d{2}-\d{2}$/.test(name) ? index : -1))
        .filter((index) => index >= 0)
        .slice(-MONTHS_KEPT);
      continue;
    }
    const record = Object.fromEntries(header.slice(0, 9).map((name, index) => [name, cells[index]]));
    const series = monthIndexes.map((index) => {
      const value = Number(cells[index]);
      return cells[index] && Number.isFinite(value) ? Math.round(value) : null;
    });
    onRow(record, series, monthIndexes.map((index) => header[index].slice(0, 7)));
  }
}

function cityFor(record, cityColumn) {
  return CITIES.find((c) => c.state === record.State && c.city === record[cityColumn]);
}

const out = { source: "Zillow Research (ZORI and ZHVI)", months: { rent: [], value: [] }, zips: {}, cities: {} };

console.log("Reading rent by ZIP code…");
await eachRow(FILES.zipRent, (record, series, months) => {
  out.months.rent = months;
  const city = cityFor(record, "City");
  if (!city) return;
  out.zips[record.RegionName] = { city: city.id, rent: series, value: null };
});

console.log("Reading home values by ZIP code (the large file)…");
await eachRow(FILES.zipValue, (record, series, months) => {
  out.months.value = months;
  const city = cityFor(record, "City");
  if (!city) return;
  const zip = (out.zips[record.RegionName] ??= { city: city.id, rent: null, value: null });
  zip.value = series;
});

console.log("Reading city-wide figures…");
await eachRow(FILES.cityRent, (record, series) => {
  const city = cityFor(record, "RegionName");
  if (city) (out.cities[city.id] ??= {}).rent = series;
});
await eachRow(FILES.cityValue, (record, series) => {
  const city = cityFor(record, "RegionName");
  if (city) (out.cities[city.id] ??= {}).value = series;
});

// ---- A point, population and land area for each ZIP code, from the 2020 Census.
const TIGER =
  "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/7/query";
const zipCodes = Object.keys(out.zips);
console.log(`Reading census facts for ${zipCodes.length} ZIP codes…`);
for (let i = 0; i < zipCodes.length; i += 40) {
  const batch = zipCodes.slice(i, i + 40);
  const query = new URLSearchParams({
    where: `ZCTA5 IN (${batch.map((zip) => `'${zip}'`).join(",")})`,
    outFields: "ZCTA5,INTPTLAT,INTPTLON,POP100,AREALAND",
    returnGeometry: "false",
    f: "json",
  });
  const response = await fetch(`${TIGER}?${query}`);
  if (!response.ok) throw new Error(`Census ZIP lookup returned ${response.status}`);
  const data = await response.json();
  for (const { attributes: a } of data.features ?? []) {
    Object.assign(out.zips[a.ZCTA5], {
      lat: Number(a.INTPTLAT),
      lng: Number(a.INTPTLON),
      population: a.POP100,
      landSqM: a.AREALAND,
    });
  }
}

// ---- Where people in each ZIP code actually live, and what that place is called.
// The Census point above is only guaranteed to be inside the ZIP code: it can land in a
// park or an airport. OpenStreetMap's Nominatim returns the centre of the addresses that
// carry each postcode, which is a far better place to measure "the area" from. It allows
// one request a second, so results are kept in the data file and reused on later runs.
let previous = {};
try {
  previous = JSON.parse(await readFile(new URL("../data/rent.json", import.meta.url), "utf8")).zips ?? {};
} catch {
  // First run: there is no earlier file to reuse from.
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NOMINATIM_HEADERS = { "User-Agent": "stoop/0.1 (address report)" };

function kmBetween(aLat, aLng, bLat, bLng) {
  const dLat = (bLat - aLat) * 111.32;
  const dLng = (bLng - aLng) * 111.32 * Math.cos((aLat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

async function addressCentre(zip, entry) {
  await sleep(1100);
  const url = `https://nominatim.openstreetmap.org/search?postalcode=${zip}&country=us&format=jsonv2&limit=1&addressdetails=1`;
  const hit = (await (await fetch(url, { headers: NOMINATIM_HEADERS })).json())[0];
  if (!hit) return null;
  const lat = Number(hit.lat);
  const lng = Number(hit.lon);
  // Ignore an answer that is nowhere near the ZIP code the Census describes.
  if (kmBetween(entry.lat, entry.lng, lat, lng) > 6) return null;
  const a = hit.address ?? {};
  return { lat, lng, name: a.neighbourhood ?? a.suburb ?? a.quarter ?? a.city_district ?? null };
}

async function nycName(lat, lng) {
  const url = `https://geosearch.planninglabs.nyc/v2/reverse?size=1&point.lat=${lat}&point.lon=${lng}`;
  const p = (await (await fetch(url)).json()).features?.[0]?.properties;
  return p?.neighbourhood ?? p?.borough ?? null;
}

const todo = zipCodes.filter((zip) => out.zips[zip].lat && !previous[zip]?.centred);
if (todo.length) {
  console.log(`Finding the residential centre of ${todo.length} ZIP codes (about ${Math.ceil((todo.length * 1.2) / 60)} minutes)…`);
}
for (const zip of zipCodes) {
  const entry = out.zips[zip];
  if (!entry.lat) continue;
  const before = previous[zip];
  if (before?.centred) {
    Object.assign(entry, { lat: before.lat, lng: before.lng, name: before.name ?? null, centred: true });
    continue;
  }
  try {
    const centre = await addressCentre(zip, entry);
    if (centre) Object.assign(entry, { lat: centre.lat, lng: centre.lng, name: centre.name });
    // New York's own geocoder names its neighbourhoods better than OpenStreetMap does.
    if (entry.city === "nyc") entry.name = (await nycName(entry.lat, entry.lng)) ?? entry.name ?? null;
    entry.name ??= before?.name ?? null;
    entry.centred = true;
  } catch {
    // Leave the Census point in place; the next run will try again.
    entry.name = before?.name ?? null;
  }
}

out.updated = new Date().toISOString().slice(0, 10);
await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(new URL("../data/rent.json", import.meta.url), JSON.stringify(out));

const counts = CITIES.map((c) => `${c.city} ${Object.values(out.zips).filter((z) => z.city === c.id).length}`);
console.log(`Wrote data/rent.json: ${counts.join(", ")} ZIP codes; months ${out.months.rent[0]} to ${out.months.rent.at(-1)}.`);
for (const c of CITIES) {
  if (!out.cities[c.id]?.rent) console.warn(`Warning: no city-wide rent series found for ${c.city}.`);
}
