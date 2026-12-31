// Turns topic scores (0 to 100) into letter grades, one overall score and a one-line verdict.
// Pure functions with no I/O, covered by tests/unit/scoring.test.ts.

import type { Topic, TopicId } from "./types";
import { clamp } from "./util";

const GRADE_BANDS: [number, string][] = [
  [93, "A"],
  [87, "A−"],
  [80, "B+"],
  [73, "B"],
  [67, "B−"],
  [60, "C+"],
  [52, "C"],
  [45, "C−"],
  [35, "D"],
];

export function gradeFor(score: number): string {
  for (const [floor, grade] of GRADE_BANDS) {
    if (score >= floor) return grade;
  }
  return "F";
}

/** True for grades that should be drawn as a warning (C+ and below). */
export function isLowGrade(grade: string | null): boolean {
  return grade !== null && /^[CDF]/.test(grade);
}

/**
 * Score for a rate compared with the city's: 75 (a B) at the city average, rising as the
 * local rate falls and dropping `pointsPerDoubling` each time it doubles.
 */
export function ratioScore(ratio: number, pointsPerDoubling: number, atAverage = 75): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 100;
  return clamp(atAverage - pointsPerDoubling * Math.log2(ratio), 5, 100);
}

/** Linear interpolation through [x, y] points sorted by x; flat beyond the ends. */
export function curve(x: number, points: [number, number][]): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

/** Weighted average of the graded topics. The user's priority topics count double. */
export function overallScore(topics: Topic[], priorities: TopicId[]): number | null {
  let total = 0;
  let weight = 0;
  for (const topic of topics) {
    if (topic.status !== "ok" || topic.score === null) continue;
    const w = priorities.includes(topic.id) ? 2 : 1;
    total += topic.score * w;
    weight += w;
  }
  // Fewer than three graded topics is too little to put a number on.
  const graded = topics.filter((t) => t.status === "ok").length;
  if (graded < 3 || weight === 0) return null;
  return Math.round(total / weight);
}

/** How each topic is named inside a sentence. */
export const TOPIC_NOUN: Record<TopicId, string> = {
  commute: "the commute",
  rent: "rent",
  safety: "safety",
  neighborhood: "what's nearby",
  light: "sunlight",
  noise: "noise",
  building: "the building's record",
  coming: "construction nearby",
};

export function listWords(items: string[]): string {
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One sentence naming the strongest and weakest topics. */
export function verdict(topics: Topic[]): string {
  const graded = topics
    .filter((t): t is Topic & { score: number } => t.status === "ok" && t.score !== null)
    .sort((a, b) => b.score - a.score);
  if (graded.length < 3) return "There isn't enough data yet to grade this address.";
  const strong = graded.filter((t) => t.score >= 80).slice(0, 2);
  const weak = graded
    .filter((t) => t.score < 60)
    .slice(-2)
    .reverse();
  const strongText = listWords(strong.map((t) => TOPIC_NOUN[t.id]));
  const weakText = listWords(weak.map((t) => TOPIC_NOUN[t.id]));
  if (strong.length && weak.length) return `Strong on ${strongText}, weak on ${weakText}.`;
  if (strong.length) return `Strong on ${strongText}, with nothing graded below a C+.`;
  if (weak.length) return `Middling overall, and weak on ${weakText}.`;
  return `Middling across the board. ${capitalise(TOPIC_NOUN[graded[0].id])} is its best point.`;
}
