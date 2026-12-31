import { expect, test } from "vitest";
import { sameAddress, stripUnit } from "@/lib/sources/geocode";

test("a fuzzy geocoder answer is accepted only for the same number and street", () => {
  expect(sameAddress("85 McClellan Street", "85 MCCLELLAN STREET")).toBe(true);
  expect(sameAddress("350 5th Ave", "350 5 AVENUE")).toBe(true);
  expect(sameAddress("112 East 167th St, Bronx", "112 EAST 167 STREET")).toBe(true);
  expect(sameAddress("214 Example Street", "214 TIER STREET")).toBe(false);
  expect(sameAddress("85 McClellan Street", "230 MCCLELLAN STREET")).toBe(false);
  expect(sameAddress("Central Park", "CENTRAL PARK")).toBe(false);
});

test("apartment and unit numbers are removed before geocoding", () => {
  expect(stripUnit("214 Example Street, Apt 5C")).toBe("214 Example Street");
  expect(stripUnit("88 Sample Avenue #2R, Queens")).toBe("88 Sample Avenue, Queens");
  expect(stripUnit("350 5th Ave")).toBe("350 5th Ave");
});
