import { expect, test } from "vitest";
import {
  censusBatchCsv,
  dahliaIsOpen,
  dateIn,
  fromDahlia,
  fromHousingConnect,
  fromMetrolist,
  metrolistStreet,
  openInBoston,
  parseCensusBatch,
  stillOpen,
  zipsNamed,
  type DahliaListing,
  type HousingConnectLottery,
  type MetrolistDevelopment,
} from "@/lib/listings/lotteries";

// Every record below is a real one, fetched on 30 December 2026 and trimmed to the fields that are read.

// --- New York: Housing Connect ---------------------------------------------------------------

const BERGEN: HousingConnectLottery = {
  lotteryId: 7737,
  lotteryName: "1530 Bergen Street Apartments ",
  rents: "1656,1894",
  lotteryEndDate: "2026-12-30T00:00:00",
  markers: [{ lat: "40.674966", lng: "-73.9326199", address: "1530 Bergen St", zip: "11213" }],
  studios: 0,
  oneBR: 3,
  twoBR: 2,
  threeBR: 0,
  fourBR: 0,
  fiveBR: 0,
  sixBR: 0,
  units: 5,
};

const LOUELLA: HousingConnectLottery = {
  lotteryId: 7678,
  lotteryName: "The Louella Senior Apartments",
  rents: "0",
  lotteryEndDate: "2027-01-14T00:00:00",
  markers: [{ lat: "40.852747", lng: "-73.902767", address: "2064 Grand Concourse", zip: "10457" }],
  studios: 25,
  oneBR: 1,
  twoBR: 0,
  threeBR: 0,
  fourBR: 0,
  fiveBR: 0,
  sixBR: 0,
  units: 26,
};

const LUMA: HousingConnectLottery = {
  lotteryId: 7736,
  lotteryName: "The Luma Living",
  rents: "950,967,1069,2084,2182,2527,2572,2842,3159,3319",
  lotteryEndDate: "2027-02-24T00:00:00",
  markers: [
    { lat: "40.687399", lng: "-73.980594", address: "362 LIVINGSTON STREET", zip: "11217" },
    { lat: "40.687311", lng: "-73.980356", address: "370 LIVINGSTON STREET", zip: "11217" },
    { lat: null, lng: null, address: "372 Livingston St", zip: "11217" },
  ],
  studios: 16,
  oneBR: 29,
  twoBR: 15,
  threeBR: 0,
  fourBR: 0,
  fiveBR: 0,
  sixBR: 0,
  units: 60,
};

test("a Housing Connect lottery becomes a listing with its rents, sizes, and building", () => {
  expect(fromHousingConnect(BERGEN)).toEqual({
    id: "nyc-7737",
    city: "nyc",
    name: "1530 Bergen Street Apartments",
    address: "1530 Bergen St",
    zip: "11213",
    lat: 40.674966,
    lng: -73.9326199,
    rentFrom: 1656,
    rentTo: 1894,
    bedrooms: [1, 2],
    units: 5,
    kind: "lottery",
    applyBy: "2026-12-30",
    url: "https://housingconnect.nyc.gov/PublicWeb/details/7737",
    source: { name: "NYC Housing Connect", url: "https://housingconnect.nyc.gov/PublicWeb/search-lotteries" },
  });
});

test("a rent of 0 means the rent depends on income, so no rent is given", () => {
  const listing = fromHousingConnect(LOUELLA);
  expect(listing.rentFrom).toBeNull();
  expect(listing.rentTo).toBeNull();
  expect(listing.bedrooms).toEqual([0, 1]);
});

test("a lottery across several buildings is placed at the first one, with capitals made readable", () => {
  const listing = fromHousingConnect(LUMA);
  expect(listing.address).toBe("362 Livingston Street");
  expect(listing.zip).toBe("11217");
  expect(listing.lat).toBe(40.687399);
  expect(listing.rentFrom).toBe(950);
  expect(listing.rentTo).toBe(3319);
  expect(listing.bedrooms).toEqual([0, 1, 2]);
});

test("a lottery with no building or rents still maps, with those fields empty", () => {
  const listing = fromHousingConnect({ ...BERGEN, markers: null, rents: null, lotteryEndDate: null, units: 0 });
  expect(listing.address).toBeNull();
  expect(listing.zip).toBeNull();
  expect(listing.lat).toBeNull();
  expect(listing.rentFrom).toBeNull();
  expect(listing.units).toBeNull();
  expect(listing.applyBy).toBeNull();
});

test("a listing is open through its last day, and always when it has no deadline", () => {
  const listing = fromHousingConnect(BERGEN);
  expect(stillOpen(listing, "2026-12-30")).toBe(true);
  expect(stillOpen(listing, "2026-12-31")).toBe(false);
  expect(stillOpen({ ...listing, applyBy: null }, "2030-01-01")).toBe(true);
});

test("today is the date in the city, not on the server", () => {
  // 01:55 UTC on the 31st is still the 30th in all three cities.
  const at = new Date("2026-12-31T01:55:00Z");
  expect(dateIn("nyc", at)).toBe("2026-12-30");
  expect(dateIn("sf", at)).toBe("2026-12-30");
  expect(dateIn("boston", new Date("2026-12-31T05:00:00Z"))).toBe("2026-12-31");
});

// --- San Francisco: DAHLIA -------------------------------------------------------------------

const TURK_AND_EDDY: DahliaListing = {
  Id: "a0W7y00000LJEZREA5",
  Name: "Turk and Eddy Apartments Waitlist",
  Tenure: "Re-rental",
  Listing_Type: "Waitlist Listing",
  Application_Due_Date: "2027-01-07T01:00:00.000+0000",
  Building_Street_Address: "165 Turk St. and 249 Eddy St.",
  Building_Zip_Code: "94102",
  Units_Available: 1,
  hasWaitlist: true,
  unitSummaries: {
    reserved: null,
    general: [
      { unitType: "Studio", minMonthlyRent: null, maxMonthlyRent: null, availability: 1.0 },
      { unitType: "1 BR", minMonthlyRent: null, maxMonthlyRent: null, availability: 0.0 },
    ],
  },
};

const ASTELLA: DahliaListing = {
  Id: "a0W7y00000LumPFEAZ",
  Name: "Astella Units 115 135",
  Tenure: "Re-rental",
  Listing_Type: "Standard Lottery",
  Application_Due_Date: "2026-12-31T01:00:00.000+0000",
  Building_Street_Address: "975 Bryant St",
  Building_Zip_Code: "94103",
  Units_Available: 2,
  hasWaitlist: false,
  unitSummaries: {
    reserved: null,
    general: [
      { unitType: "Studio", minMonthlyRent: 1560.0, maxMonthlyRent: 1560.0, availability: 2.0 },
      { unitType: "1 BR", minMonthlyRent: 1784.0, maxMonthlyRent: 1784.0, availability: 0.0 },
      { unitType: "2 BR", minMonthlyRent: 2006.0, maxMonthlyRent: 2006.0, availability: 0.0 },
      { unitType: "3 BR", minMonthlyRent: 2229.0, maxMonthlyRent: 2229.0, availability: 0.0 },
    ],
  },
};

test("a DAHLIA waitlist with income-based rent becomes a listing for every size, without a rent", () => {
  expect(fromDahlia(TURK_AND_EDDY)).toEqual({
    id: "sf-a0W7y00000LJEZREA5",
    city: "sf",
    name: "Turk and Eddy Apartments Waitlist",
    address: "165 Turk St. and 249 Eddy St.",
    zip: "94102",
    lat: null,
    lng: null,
    rentFrom: null,
    rentTo: null,
    bedrooms: [0, 1],
    units: 1,
    kind: "waitlist",
    // 01:00 UTC on 7 January is 5pm on the 6th in San Francisco.
    applyBy: "2027-01-06",
    url: "https://housing.sfgov.org/listings/a0W7y00000LJEZREA5",
    source: { name: "San Francisco DAHLIA", url: "https://housing.sfgov.org/listings/for-rent" },
  });
});

test("a DAHLIA re-rental only offers the sizes that have a unit free", () => {
  const listing = fromDahlia(ASTELLA);
  expect(listing.kind).toBe("lottery");
  expect(listing.bedrooms).toEqual([0]);
  expect(listing.rentFrom).toBe(1560);
  expect(listing.rentTo).toBe(1560);
  expect(listing.units).toBe(2);
  expect(listing.applyBy).toBe("2026-12-30");
});

test("a DAHLIA listing is open until the moment it is due, and only if it is a rental", () => {
  // Astella closed at 5pm in San Francisco on 30 December.
  expect(dahliaIsOpen(ASTELLA, new Date("2026-12-31T00:59:00Z"))).toBe(true);
  expect(dahliaIsOpen(ASTELLA, new Date("2026-12-31T01:00:00Z"))).toBe(false);
  expect(dahliaIsOpen({ ...ASTELLA, Tenure: "Resale" }, new Date("2026-12-01T00:00:00Z"))).toBe(false);
  expect(dahliaIsOpen({ ...ASTELLA, Application_Due_Date: null }, new Date("2026-12-01T00:00:00Z"))).toBe(false);
});

// --- Boston: Metrolist -----------------------------------------------------------------------

const LANDFALL: MetrolistDevelopment = {
  id: "16382581-r-w",
  title: "Landfall Community II",
  offer: "rent",
  assignment: "waitlist",
  slug: "landfall-community-ii",
  city: "Boston",
  neighborhood: "East Boston",
  streetAddress: "350 Meridian st East Boston MA",
  units: [
    { count: 2, bedrooms: 1, price: 1763, priceRate: "monthly" },
    { count: 1, bedrooms: 1, price: 1763, priceRate: "monthly" },
  ],
  incomeRestricted: true,
  applicationDueDate: "2027-02-01",
};

const HONG_LOK: MetrolistDevelopment = {
  id: "16604986-r-w",
  title: "Hong Lok House (55+)",
  offer: "rent",
  assignment: "waitlist",
  slug: "hong-lok-house-55",
  city: "Boston",
  neighborhood: "Chinatown",
  streetAddress: "15 essex street",
  units: [{ count: 1, bedrooms: 0, price: 1416, priceRate: "monthly" }],
  incomeRestricted: true,
  applicationDueDate: "2027-09-30",
};

const RIVER_STREET: MetrolistDevelopment = {
  id: "16390976-r-w",
  title: "150 River Street Village (62+)",
  offer: "rent",
  assignment: "waitlist",
  slug: "150-river-street-village-62",
  city: "Boston",
  neighborhood: "Mattapan",
  streetAddress: "150 River Street",
  units: [
    { count: 1, bedrooms: 0, price: null, priceRate: "monthly" },
    { count: 2, bedrooms: 1, price: null, priceRate: "monthly" },
    { count: 2, bedrooms: 1, price: null, priceRate: "monthly" },
    { count: 2, bedrooms: 1, price: 1836, priceRate: "monthly" },
  ],
  incomeRestricted: true,
  applicationDueDate: "2027-10-02",
};

// Posted under Boston, but the building is in Middleborough.
const MIDDLEBOROUGH: MetrolistDevelopment = {
  id: "16491921-r-f",
  title: "Middleborough Station Apartments",
  offer: "rent",
  assignment: "first",
  slug: "middleborough-station-apartments",
  city: "Boston",
  neighborhood: null,
  streetAddress: "114 West Grove Street",
  units: [
    { count: 1, bedrooms: 1, price: 2085, priceRate: "monthly" },
    { count: 1, bedrooms: 1, price: 2085, priceRate: "monthly" },
  ],
  incomeRestricted: true,
  applicationDueDate: "2026-12-31",
};

// The one market-rate listing in the feed, and one outside the city.
const CHESTNUT: MetrolistDevelopment = {
  ...MIDDLEBOROUGH,
  id: "16688781-r-f",
  title: "Chestnut Village",
  city: "Needham",
  incomeRestricted: false,
};

test("a Metrolist listing becomes a listing with a clean street and no place yet", () => {
  expect(fromMetrolist(LANDFALL)).toEqual({
    id: "boston-16382581-r-w",
    city: "boston",
    name: "Landfall Community II",
    address: "350 Meridian st",
    zip: null,
    lat: null,
    lng: null,
    rentFrom: 1763,
    rentTo: 1763,
    bedrooms: [1],
    units: 3,
    kind: "waitlist",
    applyBy: "2027-02-01",
    url: "https://www.boston.gov/metrolist/search/housing/landfall-community-ii",
    source: { name: "Boston Metrolist", url: "https://www.boston.gov/metrolist/search" },
  });
});

test("Metrolist units without a price are counted but do not set the rent", () => {
  const listing = fromMetrolist(RIVER_STREET);
  expect(listing.rentFrom).toBe(1836);
  expect(listing.rentTo).toBe(1836);
  expect(listing.bedrooms).toEqual([0, 1]);
  expect(listing.units).toBe(7);
});

test("first come, lottery, and no deadline are read from Metrolist", () => {
  expect(fromMetrolist(MIDDLEBOROUGH).kind).toBe("first-come");
  expect(fromMetrolist({ ...LANDFALL, assignment: "lottery" }).kind).toBe("lottery");
  expect(fromMetrolist({ ...LANDFALL, applicationDueDate: "" }).applyBy).toBeNull();
});

test("the street is cut out of whatever was typed into Metrolist", () => {
  const street = (streetAddress: string, neighborhood: string | null = null) =>
    metrolistStreet({ ...LANDFALL, streetAddress, neighborhood });
  expect(street("350 Meridian st East Boston MA", "East Boston")).toBe("350 Meridian st");
  expect(street("135 Clarendon St. Boston, MA.", "Back Bay")).toBe("135 Clarendon St.");
  expect(street("599 Columbus Avenue; Boston", "Roxbury")).toBe("599 Columbus Avenue");
  expect(street("50 Western Avenue Allston, MA", "Allston")).toBe("50 Western Avenue");
  expect(street("841 Parker Street, Apt 302", "Mission Hill")).toBe("841 Parker Street");
  expect(street("`1463 Dorchester Ave", "Dorchester")).toBe("1463 Dorchester Ave");
  expect(street("")).toBeNull();
});

test("only income-restricted rentals in Boston that are still open are kept, each once", () => {
  const sale = { ...LANDFALL, id: "sale", offer: "sale" };
  const all = [LANDFALL, HONG_LOK, LANDFALL, MIDDLEBOROUGH, CHESTNUT, sale];
  expect(openInBoston(all, "2026-12-31").map((development) => development.id)).toEqual([
    "16382581-r-w",
    "16604986-r-w",
    "16491921-r-f",
  ]);
  // Middleborough Station's deadline was 31 December.
  expect(openInBoston(all, "2027-01-01").map((development) => development.id)).toEqual([
    "16382581-r-w",
    "16604986-r-w",
  ]);
  expect(openInBoston([{ ...LANDFALL, applicationDueDate: "" }], "2030-01-01")).toHaveLength(1);
});

const AREAS = [
  { zip: "02111", name: "Chinatown" },
  { zip: "02115", name: "Fenway-Kenmore" },
  { zip: "02215", name: "Fenway-Kenmore" },
  { zip: "02119", name: "Roxbury" },
  { zip: "02132", name: "West Roxbury" },
  { zip: "02199", name: null },
];

test("a neighbourhood finds the ZIP codes named after it", () => {
  expect(zipsNamed("Chinatown", AREAS)).toEqual(["02111"]);
  expect(zipsNamed("Fenway", AREAS)).toEqual(["02115", "02215"]);
  expect(zipsNamed("Roxbury", AREAS)).toEqual(["02119"]);
  expect(zipsNamed("Bay Village", AREAS)).toEqual([]);
  expect(zipsNamed(null, AREAS)).toEqual([]);
});

test("each address is sent to the geocoder as a Boston address and once per ZIP code to try", () => {
  const csv = censusBatchCsv([
    { street: "350 Meridian st", zips: ["02128"] },
    { street: null, zips: ["02111"] },
    { street: '15 "essex" street', zips: ["02111", "02110"] },
  ]);
  expect(csv.split("\n")).toEqual([
    '"0.0","350 Meridian st","Boston","MA",""',
    '"0.1","350 Meridian st","","MA","02128"',
    '"2.0","15 essex street","Boston","MA",""',
    '"2.1","15 essex street","","MA","02111"',
    '"2.2","15 essex street","","MA","02110"',
  ]);
});

// The geocoder's answer to ten rows like the ones above, exactly as it came back (out of order).
const CENSUS_ANSWER = `"0.0","350 Meridian st, Boston, MA, ","Match","Exact","350 MERIDIAN ST, BOSTON, MA, 02128","-71.039287105738,42.378575601304","85711359","L"
"0.1","350 Meridian st, , MA, 02128","Match","Exact","350 MERIDIAN ST, EAST BOSTON, MA, 02128","-71.039287105738,42.378575601304","85711359","L"
"1.0","15 essex street, Boston, MA, ","Tie"
"1.1","15 essex street, , MA, 02111","Match","Exact","15 ESSEX ST, BOSTON, MA, 02111","-71.061700862977,42.35240463115","85710446","R"
"2.0","114 West Grove Street, Boston, MA, ","Match","Non_Exact","114 GROVE ST, BOSTON, MA, 02132","-71.159318730961,42.266079279961","85733744","L"
"3.0","200 Hancock, Boston, MA, ","Match","Non_Exact","200 HANCOCK ST, BOSTON, MA, 02125","-71.061045113893,42.310389843973","85713141","L"
"3.1","200 Hancock, , MA, 02124","No_Match"
"4.0","40 Boylston St, Boston, MA, ","Tie"
"3.2","200 Hancock, , MA, 02125","Match","Non_Exact","200 HANCOCK ST, DORCHESTER, MA, 02125","-71.061045113893,42.310389843973","85713141","L"
"4.1","40 Boylston St, , MA, 02110","No_Match"
`;

test("the geocoder's answer places each address it is sure of", () => {
  const placed = parseCensusBatch(CENSUS_ANSWER);
  expect(placed.get(0)).toEqual({ zip: "02128", lat: 42.378575601304, lng: -71.039287105738 });
  // A tie as a Boston address, settled by the Chinatown ZIP code.
  expect(placed.get(1)).toEqual({ zip: "02111", lat: 42.35240463115, lng: -71.061700862977 });
  // "114 Grove St" is not "114 West Grove Street".
  expect(placed.has(2)).toBe(false);
  // "200 Hancock St" is a fair reading of "200 Hancock".
  expect(placed.get(3)?.zip).toBe("02125");
  // A tie that the neighbourhood's ZIP code did not settle.
  expect(placed.has(4)).toBe(false);
  expect(parseCensusBatch("").size).toBe(0);
});
