import { expect, test } from "vitest";
import { estimateMinutes, reachKm } from "@/lib/commute";
import { curve, gradeFor, isLowGrade, overallScore, ratioScore, verdict } from "@/lib/scoring";
import { comingTopic, safetyTopic } from "@/lib/topics";
import type { ConstructionStats, CrimeStats, Geo, Topic, TopicId } from "@/lib/types";

function topic(id: TopicId, score: number | null): Topic {
  return {
    id,
    title: id,
    status: score === null ? "unavailable" : "ok",
    score,
    grade: score === null ? null : gradeFor(score),
    headline: null,
    detail: "",
    summary: null,
    facts: [],
    sources: [],
  };
}

test("scores map to letter grades at the band edges", () => {
  expect(gradeFor(100)).toBe("A");
  expect(gradeFor(93)).toBe("A");
  expect(gradeFor(92)).toBe("A−");
  expect(gradeFor(80)).toBe("B+");
  expect(gradeFor(75)).toBe("B");
  expect(gradeFor(59)).toBe("C");
  expect(gradeFor(34)).toBe("F");
  expect(isLowGrade("C+")).toBe(true);
  expect(isLowGrade("B−")).toBe(false);
});

test("a rate at the city average scores a B, and each doubling costs the same amount", () => {
  expect(ratioScore(1, 40)).toBe(75);
  expect(ratioScore(2, 40)).toBe(35);
  expect(ratioScore(0.5, 40)).toBe(100);
  expect(ratioScore(100, 40)).toBe(5);
});

test("curve interpolates between points and is flat beyond them", () => {
  const points: [number, number][] = [[0, 0], [10, 100]];
  expect(curve(-5, points)).toBe(0);
  expect(curve(5, points)).toBe(50);
  expect(curve(50, points)).toBe(100);
});

test("the overall score counts priority topics double and ignores ungraded ones", () => {
  const topics = [topic("commute", 90), topic("rent", 60), topic("safety", 60), topic("noise", null)];
  expect(overallScore(topics, [])).toBe(70);
  expect(overallScore(topics, ["commute"])).toBe(75);
  expect(overallScore([topic("commute", 90), topic("rent", 60)], [])).toBeNull();
});

test("the verdict names the strongest and weakest topics", () => {
  const text = verdict([topic("commute", 95), topic("rent", 85), topic("noise", 40), topic("safety", 70)]);
  expect(text).toBe("Strong on the commute and rent, weak on noise.");
  expect(verdict([topic("commute", 95)])).toMatch(/isn't enough data/);
});

const geo: Geo = {
  city: "nyc",
  input: "1 Test St",
  label: "1 Test St",
  lat: 40.7,
  lng: -74,
  zip: "10001",
  // 20,000 people in one square kilometre, denser than the New York average.
  tract: { geoid: "1", population: 20_000, landSqM: 1_000_000 },
  ids: {},
  neighborhood: null,
};

test("safety compares the local rate per resident with the city's", () => {
  const residents = 0.02 * Math.PI * 400 * 400; // people within 400 m
  const cityRate = 0.05; // reports per resident across the city
  const crime: CrimeStats = {
    radiusM: 400,
    periodLabel: "2026",
    periodDays: 365,
    nearby: Math.round(residents * cityRate * 0.5),
    nearbyPrevious: null,
    cityTotal: Math.round(8_804_190 * cityRate),
    categories: [],
    source: { name: "test" },
  };
  const result = safetyTopic(crime, geo);
  expect(result.headline).toBe("−50%");
  expect(result.grade).toBe("A");
});

test("a tall building filed next door costs far more than one two blocks away", () => {
  const base: Omit<ConstructionStats, "projects"> = { radiusM: 250, sinceLabel: "filed since 2024", source: { name: "test" } };
  const project = (distanceM: number) => ({
    label: "New 12-story building",
    address: null,
    lat: 0,
    lng: 0,
    stories: 12,
    units: null,
    filed: null,
    status: null,
    distanceM,
  });
  const near = comingTopic({ ...base, projects: [project(20)] }, geo);
  const far = comingTopic({ ...base, projects: [project(220)] }, geo);
  const none = comingTopic({ ...base, projects: [] }, geo);
  expect(near.score!).toBeLessThan(far.score! - 30);
  expect(none.grade).toBe("A");
  expect(none.summary).toBe("Nothing filed nearby");
});

test("the commute estimate and its inverse agree", () => {
  for (const mode of ["transit", "bike", "walk", "car"] as const) {
    const km = reachKm(40, mode);
    expect(Math.abs(estimateMinutes(km, mode) - 40)).toBeLessThanOrEqual(1);
  }
});
