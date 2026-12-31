import { expect, test } from "vitest";
import { CITY_ORDER } from "@/lib/cities/meta";
import { AFFORDABLE_LISTING_CITIES, dateIn, openAffordableListings, stillOpen } from "@/lib/listings/lotteries";

test("New York, San Francisco, and Boston have a source", () => {
  expect([...AFFORDABLE_LISTING_CITIES].sort()).toEqual(["boston", "nyc", "sf"]);
});

// An empty list can be right (nothing open today), so this checks the shape of whatever comes back
// and prints enough for a person to judge it.
test.each(AFFORDABLE_LISTING_CITIES)("%s: what is open today has the right shape", async (city) => {
  const started = Date.now();
  const listings = await openAffordableListings(city);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const placed = listings.filter((listing) => listing.zip).length;
  const priced = listings.filter((listing) => listing.rentFrom !== null).length;
  const located = listings.filter((listing) => listing.lat !== null).length;
  console.log(
    `${city}: ${listings.length} open in ${seconds}s; ${placed} with a ZIP code, ${located} with coordinates, ${priced} with a rent`,
  );
  for (const listing of listings.slice(0, 2)) console.log(JSON.stringify(listing));
  const unplaced = listings.filter((listing) => !listing.zip).map((listing) => `${listing.name} (${listing.address})`);
  if (unplaced.length > 0) console.log(`${city}: no ZIP code for ${unplaced.join("; ")}`);

  const today = dateIn(city, new Date());
  expect(new Set(listings.map((listing) => listing.id)).size).toBe(listings.length);
  for (const listing of listings) {
    expect(listing.city).toBe(city);
    expect(listing.id.startsWith(`${city}-`)).toBe(true);
    expect(listing.name).toBeTruthy();
    expect(listing.url).toMatch(/^https:\/\//);
    expect(listing.source.name).toBeTruthy();
    expect(["lottery", "first-come", "waitlist"]).toContain(listing.kind);
    expect(stillOpen(listing, today)).toBe(true);
    if (listing.applyBy !== null) expect(listing.applyBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    if (listing.zip !== null) expect(listing.zip).toMatch(/^\d{5}$/);
    expect(listing.lat === null).toBe(listing.lng === null);
    if (listing.lat !== null && listing.lng !== null) {
      expect(Math.abs(listing.lat)).toBeLessThanOrEqual(90);
      expect(listing.lng).toBeLessThan(-60);
    }
    expect(listing.rentFrom === null).toBe(listing.rentTo === null);
    if (listing.rentFrom !== null && listing.rentTo !== null) {
      expect(listing.rentFrom).toBeGreaterThan(0);
      expect(listing.rentTo).toBeGreaterThanOrEqual(listing.rentFrom);
    }
    for (const bedrooms of listing.bedrooms) expect(bedrooms).toBeGreaterThanOrEqual(0);
    if (listing.units !== null) expect(listing.units).toBeGreaterThan(0);
  }
  // Deadlines come soonest first.
  const deadlines = listings.map((listing) => listing.applyBy ?? "9999");
  expect(deadlines).toEqual([...deadlines].sort());

  // A second call is answered from memory.
  expect(await openAffordableListings(city)).toBe(listings);
});

test("cities without a source answer with an empty list and no request", async () => {
  for (const city of CITY_ORDER.filter((id) => !AFFORDABLE_LISTING_CITIES.includes(id))) {
    expect(await openAffordableListings(city)).toEqual([]);
  }
});
