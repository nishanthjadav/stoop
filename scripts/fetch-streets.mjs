// Builds data/streets.json: the street names in each city, used to complete an address
// as it is typed (see src/lib/addresses.ts). New York is not here because the city runs
// its own address search.
//
// Names come from OpenStreetMap through the Overpass API (free, no key). Each name carries
// the number of road segments that have it, which ranks long streets above short ones.
// Streets rarely change, so the monthly data job is more than often enough.

import { writeFile } from "node:fs/promises";

const OVERPASS = "https://overpass-api.de/api/interpreter";
const USER_AGENT = "stoop/0.1 (address report)";

// The city boundary to search inside: its OpenStreetMap name and state.
const CITIES = [
  { id: "sf", name: "San Francisco", state: "US-CA" },
  { id: "chicago", name: "Chicago", state: "US-IL" },
  { id: "boston", name: "Boston", state: "US-MA" },
  { id: "philly", name: "Philadelphia", state: "US-PA" },
  { id: "pittsburgh", name: "Pittsburgh", state: "US-PA" },
];

// Roads that carry street addresses. Motorways, alleys, driveways, and footpaths do not.
const ROADS = "residential|primary|secondary|tertiary|unclassified|living_street|trunk|pedestrian";

async function streetsIn(city) {
  const query = `
    [out:csv(name;false)][timeout:170];
    area["ISO3166-2"="${city.state}"]->.state;
    rel(area.state)["boundary"="administrative"]["name"="${city.name}"]["admin_level"~"^(6|8)$"];
    map_to_area->.city;
    way(area.city)["highway"~"^(${ROADS})$"]["name"];
    out tags;`;
  const response = await fetch(OVERPASS, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
    body: "data=" + encodeURIComponent(query),
  });
  if (!response.ok) throw new Error(`Overpass returned ${response.status} for ${city.name}`);
  const counts = new Map();
  for (const line of (await response.text()).split("\n")) {
    // A quoted CSV cell means the name has a comma or a quote in it; those are not street names.
    const name = line.trim();
    if (!name || name.startsWith('"') || name.includes(";") || name.length > 60) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const cities = {};
for (const city of CITIES) {
  let streets = [];
  for (let attempt = 1; attempt <= 3 && streets.length === 0; attempt++) {
    try {
      streets = await streetsIn(city);
    } catch (error) {
      console.error(`${city.name}: ${error.message}${attempt < 3 ? ", retrying in 20 seconds" : ""}`);
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 20_000));
    }
  }
  // A city with implausibly few streets means the boundary lookup failed, not that the city shrank.
  if (streets.length < 500) throw new Error(`Only ${streets.length} streets found for ${city.name}; keeping the old file.`);
  cities[city.id] = streets;
  console.log(`${city.name}: ${streets.length} street names`);
  await new Promise((resolve) => setTimeout(resolve, 3000));
}

await writeFile(
  new URL("../data/streets.json", import.meta.url),
  JSON.stringify({ updated: new Date().toISOString().slice(0, 10), cities }) + "\n",
);
console.log("Wrote data/streets.json");
