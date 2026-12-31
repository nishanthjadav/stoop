import { expect, test } from "vitest";
import { listingLinks } from "@/lib/listings/links";
import { rentcastQuery, toListing, toMarketRents } from "@/lib/listings/rentcast";

test("a RentCast search asks for active listings in a circle, filtered by rent and bedrooms", () => {
  const query = new URLSearchParams(
    rentcastQuery({ lat: 40.724, lng: -73.997, radiusMiles: 4.5, rentMax: 4000, bedrooms: 1 }),
  );
  expect(query.get("latitude")).toBe("40.724");
  expect(query.get("radius")).toBe("4.5");
  expect(query.get("status")).toBe("Active");
  expect(query.get("bedrooms")).toBe("1");
  expect(query.get("price")).toBe("*:4000");
  expect(query.get("limit")).toBe("500");
});

test("three bedrooms means three or more, a studio is zero, and no rent limit sends no price", () => {
  const search = { lat: 1, lng: 2, radiusMiles: 250, rentMax: null };
  const three = new URLSearchParams(rentcastQuery({ ...search, bedrooms: 3 }, 500));
  expect(three.get("bedrooms")).toBe("3:*");
  expect(three.get("price")).toBeNull();
  expect(three.get("offset")).toBe("500");
  // RentCast's largest radius is 100 miles.
  expect(three.get("radius")).toBe("100");
  expect(new URLSearchParams(rentcastQuery({ ...search, bedrooms: 0 })).get("bedrooms")).toBe("0");
});

test("a listing from RentCast's documentation becomes a Stoop listing", () => {
  // The first example on https://developers.rentcast.io/reference/rental-listings-long-term
  const listing = toListing({
    id: "2005-Arborside-Dr,-Austin,-TX-78754",
    addressLine1: "2005 Arborside Dr",
    addressLine2: null,
    city: "Austin",
    zipCode: "78754",
    latitude: 30.35837,
    longitude: -97.66508,
    bedrooms: 3,
    bathrooms: 2.5,
    price: 2200,
    listedDate: "2024-09-18T00:00:00.000Z",
    daysOnMarket: 13,
  });
  expect(listing).toEqual({
    id: "2005-Arborside-Dr,-Austin,-TX-78754",
    address: "2005 Arborside Dr",
    lookup: "2005 Arborside Dr, Austin",
    zip: "78754",
    lat: 30.35837,
    lng: -97.66508,
    rent: 2200,
    bedrooms: 3,
    bathrooms: 2.5,
    listed: "2024-09-18",
    daysOnMarket: 13,
  });
});

test("a unit is shown but left out of the report lookup, and records without a rent are dropped", () => {
  const listing = toListing({ id: "x", addressLine1: "10 Example St", addressLine2: "Apt 4B", city: "Boston", price: 3100 });
  expect(listing?.address).toBe("10 Example St, Apt 4B");
  expect(listing?.lookup).toBe("10 Example St, Boston");
  expect(toListing({ id: "y", addressLine1: "10 Example St" })).toBeNull();
  expect(toListing({ id: "z", price: 2000 })).toBeNull();
});

const TODAY = new Date("2026-12-30T12:00:00Z");
const urlOf = (groups: ReturnType<typeof listingLinks>, label: string) =>
  groups.flatMap((group) => group.links).find((link) => link.label === label)?.url;

test("a year or more shows standard listings and affordable housing, filtered to the search", () => {
  const groups = listingLinks("nyc", { zip: "10012" }, { rentMax: 4000, bedrooms: 1, stayMonths: 12 }, TODAY);
  expect(groups.map((group) => group.title)).toEqual(["Listings", "Affordable housing"]);
  expect(urlOf(groups, "StreetEasy")).toBe("https://streeteasy.com/for-rent/nyc/price:-4000%7Cbeds:1%7Czip:10012");
  expect(urlOf(groups, "Apartments.com")).toBe("https://www.apartments.com/new-york-ny-10012/1-bedrooms-under-4000/");
  expect(urlOf(groups, "Zumper")).toBe("https://www.zumper.com/apartments-for-rent/new-york-ny/10012/1-beds/under-4000");
  expect(urlOf(groups, "HotPads")).toBe("https://hotpads.com/10012/apartments-for-rent?beds=1&price=0-4000");
  expect(urlOf(groups, "Trulia")).toBe("https://www.trulia.com/for_rent/10012_zip/1_beds/0-4000_price/");
  expect(urlOf(groups, "Craigslist")).toBe(
    "https://newyork.craigslist.org/search/apa?postal=10012&search_distance=1&max_price=4000&min_bedrooms=1&max_bedrooms=1",
  );
  const zillow = new URL(urlOf(groups, "Zillow")!);
  expect(zillow.pathname).toBe("/new-york-ny-10012/rentals/");
  const state = JSON.parse(zillow.searchParams.get("searchQueryState")!);
  expect(state.filterState.mp).toEqual({ max: 4000 });
  expect(state.filterState.beds).toEqual({ min: 1, max: 1 });
});

test("where a site's studio or city encoding is unconfirmed, the link is broader instead of guessed", () => {
  const queens = listingLinks("nyc", { zip: "11104" }, { rentMax: 3500, bedrooms: 0, stayMonths: 12 }, TODAY);
  // Outside Manhattan, Zillow gets the plain ZIP-code search.
  expect(urlOf(queens, "Zillow")).toBe("https://www.zillow.com/homes/for_rent/11104_rb/");
  expect(urlOf(queens, "StreetEasy")).toBe("https://streeteasy.com/for-rent/nyc/price:-3500%7Czip:11104");
  expect(urlOf(queens, "Trulia")).toBe("https://www.trulia.com/for_rent/11104_zip/0-3500_price/");
  expect(urlOf(queens, "Apartments.com")).toBe("https://www.apartments.com/new-york-ny-11104/studios-under-3500/");
  // Only New York has StreetEasy.
  const sf = listingLinks("sf", { zip: "94110" }, { rentMax: null, bedrooms: 2, stayMonths: 12 }, TODAY);
  expect(urlOf(sf, "StreetEasy")).toBeUndefined();
  expect(urlOf(sf, "Zumper")).toBe("https://www.zumper.com/apartments-for-rent/san-francisco-ca/94110/2-beds");
  expect(urlOf(sf, "DAHLIA")).toBe("https://housing.sfgov.org/listings/for-rent");
});

test("a short stay puts sublet and furnished sites first, dated from the first of next month", () => {
  const groups = listingLinks("nyc", { zip: "10012" }, { rentMax: 4000, bedrooms: 1, stayMonths: 3 }, TODAY);
  expect(groups.map((group) => group.title)).toEqual(["Short stays", "Year leases"]);
  expect(groups[0].links.map((link) => link.label)).toEqual([
    "Leasebreak",
    "Craigslist sublets",
    "Furnished Finder",
    "Airbnb monthly",
    "Zumper short-term",
    "Apartments.com short-term",
    "June Homes",
    "Blueground",
  ]);
  expect(urlOf(groups, "Leasebreak")).toBe(
    "https://www.leasebreak.com/advanced-search?asm[minPrice]=0&asm[maxPrice]=4000&asm[apartmentSizeId]=2&asm[privateRoom]=entire&asm[show12mo]=No&asm[state]=1",
  );
  const airbnb = new URL(urlOf(groups, "Airbnb monthly")!);
  expect(airbnb.pathname).toBe("/s/10012--New-York--NY/homes");
  expect(airbnb.searchParams.get("monthly_start_date")).toBe("2027-01-01");
  expect(airbnb.searchParams.get("monthly_end_date")).toBe("2027-04-01");
  expect(airbnb.searchParams.get("monthly_length")).toBe("3");
  expect(airbnb.searchParams.get("price_max")).toBe("4000");
  const furnished = new URL(urlOf(groups, "Furnished Finder")!);
  expect(furnished.pathname).toBe("/housing/us--ny--new-york");
  expect(JSON.parse(furnished.searchParams.get("moveDate")!)).toEqual({ in: "2027-01-01" });
  expect(JSON.parse(furnished.searchParams.get("filters")!)).toEqual({ bedroomCount: 1, exactMatchBedroom: true });
  expect(urlOf(groups, "Apartments.com short-term")).toBe(
    "https://www.apartments.com/new-york-ny-10012/1-bedrooms-under-4000/short-term/",
  );
});

test("short-stay sites that do not cover a city are left out, and a studio uses each site's own code", () => {
  const groups = listingLinks("pittsburgh", { zip: "15213" }, { rentMax: 2000, bedrooms: 0, stayMonths: 1 }, TODAY);
  const labels = groups[0].links.map((link) => link.label);
  expect(labels).not.toContain("Leasebreak");
  expect(labels).not.toContain("Blueground");
  expect(labels).not.toContain("June Homes");
  const furnished = new URL(urlOf(groups, "Furnished Finder")!);
  expect(furnished.pathname).toBe("/housing/us--pa--pittsburgh");
  expect(JSON.parse(furnished.searchParams.get("filters")!).bedroomCount).toBe(9);
  expect(urlOf(groups, "Zumper short-term")).toBe(
    "https://www.zumper.com/apartments-for-rent/pittsburgh-pa/15213/studios/under-2000/short-term",
  );
});

test("RentCast's market figures become median rents by bedroom count", () => {
  // Shape from https://developers.rentcast.io/reference/market-statistics
  const market = toMarketRents("29611", {
    rentalData: {
      lastUpdatedDate: "2025-08-26T00:00:00.000Z",
      dataByBedrooms: [
        { bedrooms: 2, medianRent: 1350, totalListings: 30 },
        { bedrooms: 1, medianRent: 945, totalListings: 14 },
        { bedrooms: 3, medianRent: null, totalListings: 0 },
      ],
    },
  });
  expect(market.updated).toBe("2025-08-26");
  expect(market.byBedroom).toEqual([
    { bedrooms: 1, median: 945, listings: 14 },
    { bedrooms: 2, median: 1350, listings: 30 },
  ]);
  expect(toMarketRents("00000", {}).byBedroom).toEqual([]);
});
