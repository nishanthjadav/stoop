"use client";

// The ranked areas. Each row is two quiet lines; picking two with "Add to compare" offers
// a side-by-side view of them.

import Link from "next/link";
import { useState } from "react";
import ui from "@/components/ui.module.css";
import { MODE_WORDS, criteriaQuery, type Criteria } from "@/lib/criteria";
import { isLowGrade } from "@/lib/scoring";
import type { AreaSuggestion } from "@/lib/suggest";
import styles from "./explore.module.css";

export interface AreaRowData {
  area: AreaSuggestion;
  links: { label: string; url: string }[];
}

function Letter({ grade }: { grade: string | null }) {
  if (!grade) return <span className={ui.muted}>not graded</span>;
  return <span className={isLowGrade(grade) ? styles.low : styles.letter}>{grade}</span>;
}

export default function AreaList({ rows, criteria }: { rows: AreaRowData[]; criteria: Criteria }) {
  // ZIP codes picked for comparing, oldest first. A third pick replaces the oldest.
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (zip: string) =>
    setPicked((current) => (current.includes(zip) ? current.filter((z) => z !== zip) : [...current, zip].slice(-2)));
  // Two ZIP codes can share a neighbourhood name, so the ZIP code is added when both are picked.
  const name = (zip: string) => {
    const found = rows.find((row) => row.area.zip === zip)?.area.name ?? zip;
    const shared =
      picked.length === 2 && new Set(picked.map((z) => rows.find((r) => r.area.zip === z)?.area.name)).size === 1;
    return shared ? `${found} ${zip}` : found;
  };

  return (
    <>
      <ol className={styles.list}>
        {rows.map(({ area, links }, index) => {
          const topic = (id: string) => area.topics.find((t) => t.id === id);
          const commute = topic("commute");
          const safety = topic("safety");
          const nearby = topic("neighborhood");
          const over: string[] = [];
          if (area.overBudget > 0) over.push(`$${area.overBudget.toLocaleString("en-US")} over budget`);
          if (area.overCommute > 0) over.push(`${area.overCommute} min over your longest trip`);
          const selected = picked.includes(area.zip);
          return (
            <li key={area.zip} className={`${styles.area} reveal`} style={{ "--i": index + 2 } as React.CSSProperties}>
              <div className={styles.areaHead}>
                <span className={styles.rank} aria-hidden="true">
                  {index + 1}
                </span>
                <h2 className={styles.areaName}>
                  {area.name} <span className={styles.zip}>{area.zip}</span>
                </h2>
                {area.score === null ? (
                  <span className={styles.areaScore}>–</span>
                ) : (
                  <>
                    <span
                      aria-hidden="true"
                      className={`${styles.areaScore} count`}
                      style={{ "--target": area.score, "--i": index + 2 } as React.CSSProperties}
                    />
                    <span className="sr-only">Scores {area.score} out of 100</span>
                  </>
                )}
              </div>
              <p className={styles.facts}>
                {commute?.status === "ok" && (
                  <span>
                    {commute.headline} by {MODE_WORDS[area.commuteMode ?? criteria.modes[0]]}
                  </span>
                )}
                <span>${area.rent.toLocaleString("en-US")} rent</span>
                <span>
                  Safety <Letter grade={safety?.grade ?? null} />
                </span>
                <span>
                  Nearby <Letter grade={nearby?.grade ?? null} />
                </span>
                {over.map((text) => (
                  <span key={text} className={styles.over}>
                    {text}
                  </span>
                ))}
              </p>
              <p className={styles.actions}>
                <button
                  type="button"
                  className={styles.textButton}
                  aria-pressed={selected}
                  onClick={() => toggle(area.zip)}
                >
                  {selected ? "Added to compare" : "Add to compare"}
                </button>
                {links.map((link) => (
                  <a key={link.label} href={link.url} target="_blank" rel="noreferrer">
                    Listings on {link.label}
                  </a>
                ))}
              </p>
            </li>
          );
        })}
      </ol>

      {picked.length > 0 && (
        <div className={`${ui.card} ${styles.compareBar} fade`} role="status">
          {picked.length === 1 ? (
            <span>
              <strong>{name(picked[0])}</strong> added. Pick one more area to compare.
            </span>
          ) : (
            <>
              <span>
                <strong>{name(picked[0])}</strong> and <strong>{name(picked[1])}</strong>
              </span>
              <Link
                className={ui.button}
                style={{ height: 44 }}
                href={`/compare?${criteriaQuery(criteria, { az: picked[0], bz: picked[1] })}`}
              >
                Compare
              </Link>
            </>
          )}
          <button type="button" className={styles.textButton} onClick={() => setPicked([])}>
            Clear
          </button>
        </div>
      )}
    </>
  );
}
