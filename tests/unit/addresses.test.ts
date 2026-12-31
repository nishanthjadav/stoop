import { expect, test } from "vitest";
import { completeStreet, readableNycAddress } from "@/lib/addresses";

const values = (city: Parameters<typeof completeStreet>[0], text: string) =>
  completeStreet(city, text).map((suggestion) => suggestion.value);

test("a house number and the start of a street name complete to full streets, biggest first", () => {
  expect(values("sf", "1390 mar")[0]).toBe("1390 Market Street");
  expect(values("philly", "1500 mark")[0]).toBe("1500 Market Street");
  expect(values("pittsburgh", "4200 fif")).toEqual(["4200 Fifth Avenue"]);
});

test("abbreviations, spelled-out words, and a missing direction all match", () => {
  expect(values("boston", "75 st alph")).toEqual(["75 Saint Alphonsus Street"]);
  expect(values("chicago", "1060 w addison street")).toEqual(["1060 West Addison Street"]);
  expect(values("chicago", "233 wack")[0]).toBe("233 South Wacker Drive");
  expect(values("sf", "3251 20")).toContain("3251 20th Avenue");
});

test("nothing is suggested without a house number, or once the street is finished", () => {
  expect(values("sf", "market")).toEqual([]);
  expect(values("sf", "1390 ")).toEqual([]);
  expect(values("sf", "1390 Market Street, Apt 4")).toEqual([]);
});

test("New York's numbered streets get their endings back", () => {
  expect(readableNycAddress("350 5 AVENUE")).toBe("350 5th Avenue");
  expect(readableNycAddress("45-10 94 STREET")).toBe("45-10 94th Street");
  expect(readableNycAddress("112 EAST 167 STREET")).toBe("112 East 167th Street");
  expect(readableNycAddress("120 BROADWAY")).toBe("120 Broadway");
});
