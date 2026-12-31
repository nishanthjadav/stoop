import { expect, test } from "vitest";
import { listingLinks } from "@/lib/listings/links";
import { rentcastQuery, toListing } from "@/lib/listings/rentcast";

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

test("a short stay puts short-stay sites first; a year or more shows standard listings only", () => {
  const area = { zip: "10012", name: "SoHo" };
  const year = listingLinks("nyc", area, { rentMax: 4000, bedrooms: 1, stayMonths: 12 });
  expect(year.map((group) => group.title)).toEqual(["Listings"]);
  const summer = listingLinks("nyc", area, { rentMax: 4000, bedrooms: 1, stayMonths: 3 });
  expect(summer[0].title).toBe("Short stays");
  expect(summer[0].links.length).toBeGreaterThan(0);
  expect(summer.length).toBe(2);
});
