// Bike-share docks near an address, from each system's public station feed (GBFS: free,
// no key). The feed lists every dock in the system, so it is fetched once a day per city
// and searched in memory.

import type { CityId, Source } from "../types";
import { distanceM } from "../util";
import { getJson, HOURS, memo } from "./http";

const SYSTEMS: Record<CityId, { name: string; feed: string; site: string }> = {
  nyc: {
    name: "Citi Bike",
    feed: "https://gbfs.lyft.com/gbfs/2.3/bkn/en/station_information.json",
    site: "https://citibikenyc.com",
  },
  sf: {
    name: "Bay Wheels",
    feed: "https://gbfs.lyft.com/gbfs/2.3/bay/en/station_information.json",
    site: "https://www.lyft.com/bikes/bay-wheels",
  },
  chicago: {
    name: "Divvy",
    feed: "https://gbfs.lyft.com/gbfs/2.3/chi/en/station_information.json",
    site: "https://divvybikes.com",
  },
  boston: {
    name: "Bluebikes",
    feed: "https://gbfs.lyft.com/gbfs/1.1/bos/en/station_information.json",
    site: "https://bluebikes.com",
  },
  philly: {
    name: "Indego",
    feed: "https://gbfs.bcycle.com/bcycle_indego/station_information.json",
    site: "https://www.rideindego.com",
  },
  pittsburgh: {
    name: "POGOH",
    feed: "https://pittsburgh.publicbikesystem.net/customer/gbfs/v2/en/station_information",
    site: "https://pogoh.com",
  },
};

/** About a five-minute walk. */
const NEARBY_M = 400;

interface Feed {
  data: { stations: { name?: string; lat?: number; lon?: number }[] };
}

export interface BikeShare {
  /** The system's name, e.g. "Citi Bike". */
  system: string;
  /** Straight-line metres to the nearest dock, and its name. Null when the system has none within 2 km. */
  nearestM: number | null;
  nearestName: string | null;
  /** Docks within about a five-minute walk. */
  nearby: number;
  source: Source;
}

function stations(city: CityId): Promise<{ name: string; lat: number; lng: number }[]> {
  return memo(`bikeshare:${city}`, 24 * HOURS, async () => {
    const feed = await getJson<Feed>(SYSTEMS[city].feed);
    return feed.data.stations
      .filter((s): s is { name?: string; lat: number; lon: number } => typeof s.lat === "number" && typeof s.lon === "number")
      .map((s) => ({ name: s.name ?? "Unnamed dock", lat: s.lat, lng: s.lon }));
  });
}

export async function bikeShareNear(city: CityId, lat: number, lng: number): Promise<BikeShare> {
  const system = SYSTEMS[city];
  let nearest: { name: string; metres: number } | null = null;
  let nearby = 0;
  for (const station of await stations(city)) {
    const metres = distanceM(lat, lng, station.lat, station.lng);
    if (metres <= NEARBY_M) nearby++;
    if (!nearest || metres < nearest.metres) nearest = { name: station.name, metres };
  }
  const close = nearest && nearest.metres <= 2000 ? nearest : null;
  return {
    system: system.name,
    nearestM: close ? Math.round(close.metres) : null,
    nearestName: close?.name ?? null,
    nearby,
    source: { name: `${system.name} station feed`, url: system.site },
  };
}
