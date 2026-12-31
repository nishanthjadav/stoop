import type { CityAdapter, CityId } from "../types";
import { boston } from "./boston";
import { chicago } from "./chicago";
import { nyc } from "./nyc";
import { philly } from "./philly";
import { pittsburgh } from "./pittsburgh";
import { sf } from "./sf";

/**
 * Chicago logs under 1,000 noise complaints a year across the whole city, Boston stopped
 * publishing its noise category in June 2026, and Pittsburgh rounds each complaint's location
 * to a grid about a kilometre across. None says anything reliable about one block (no
 * complaints nearby does not mean quiet), so noise is left ungraded in all three rather than
 * shown as a misleading grade. The adapters still contain the queries if the data improves.
 * Philadelphia publishes no noise complaints at all, so its adapter has nothing to turn off.
 */
function withoutNoise(adapter: CityAdapter): CityAdapter {
  return { ...adapter, noise: async () => null };
}

/** To add a city: write an adapter, add it here, and add its entry to meta.ts and scripts/fetch-rent.mjs. */
export const ADAPTERS: Record<CityId, CityAdapter> = {
  nyc,
  sf,
  chicago: withoutNoise(chicago),
  boston: withoutNoise(boston),
  philly,
  pittsburgh: withoutNoise(pittsburgh),
};
