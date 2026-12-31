// What homes of each size are listed for in a ZIP code, for the rent section of a report.
// Needs RENTCAST_API_KEY. The figures change monthly, so an answer is kept for 30 days, and
// the last ten requests of each month are left for Explore's listing searches.

import "server-only";
import { remember, remembered, spendRequest } from "./index";
import { rentcastMarket, type MarketRents } from "./rentcast";

const THIRTY_DAYS_MS = 30 * 86_400_000;
const KEPT_FOR_EXPLORE = 10;

export function marketEnabled(): boolean {
  return Boolean(process.env.RENTCAST_API_KEY);
}

/** Throws if the service fails or the month's allowance is nearly used up. */
export async function marketRents(zip: string): Promise<MarketRents> {
  const key = `rentcast-market|${zip}`;
  const stored = await remembered<MarketRents>(key, THIRTY_DAYS_MS);
  if (stored) return stored;
  const limit = Math.round(Number(process.env.RENTCAST_MONTHLY_LIMIT)) || 50;
  const result = await rentcastMarket(zip, () => spendRequest("rentcast", limit, KEPT_FOR_EXPLORE));
  await remember(key, result);
  return result;
}
