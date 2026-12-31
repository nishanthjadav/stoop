"use client";

// The ranked areas. A row shows the name, the commute, the rent, and the score; opening it
// shows the grades, any matching listings, sites to search for more, and "Add to compare". Picking two offers a
// side-by-side view of them.

import Link from "next/link";
import { useState } from "react";
import { Chevron } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { MODE_WORDS, criteriaQuery, type Criteria } from "@/lib/criteria";
import { isLowGrade } from "@/lib/scoring";
import type { LinkGroup } from "@/lib/listings/links";
import { reportHref } from "@/lib/params";
import type { AreaSuggestion } from "@/lib/suggest";
import { plural } from "@/lib/util";
import styles from "./explore.module.css";

export interface AreaRowData {
  area: AreaSuggestion;
  /** Outside sites to search for listings in this area, grouped by kind of lease. */
  groups: LinkGroup[];
}

const AFFORDABLE_KIND = {
  lottery: "lottery",
  "first-come": "first come",
  waitlist: "waitlist",
} as const;

/** The rent range of an income-restricted listing, which depends on the applicant's income band. */
function affordableRent(home: AreaSuggestion["affordable"][number]): string {
  if (home.rentFrom === null) return "Varies";
  const from = `$${home.rentFrom.toLocaleString("en-US")}`;
  return home.rentTo !== null && home.rentTo > home.rentFrom
    ? `${from}+`
    : from;
}

/** "2026-12-30" as "Dec 30". */
function shortDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function bedroomText(bedrooms: number | null): string | null {
  if (bedrooms === null) return null;
  return bedrooms === 0 ? "Studio" : plural(bedrooms, "bedroom");
}

function listedText(days: number | null): string | null {
  if (days === null) return null;
  return days <= 0 ? "listed today" : `listed ${plural(days, "day")} ago`;
}

function Letter({ grade }: { grade: string | null }) {
  if (!grade) return <span className={ui.muted}>not graded</span>;
  return (
    <span className={isLowGrade(grade) ? styles.low : styles.letter}>
      {grade}
    </span>
  );
}

export default function AreaList({
  rows,
  criteria,
}: {
  rows: AreaRowData[];
  criteria: Criteria;
}) {
  // ZIP codes picked for comparing, oldest first. A third pick replaces the oldest.
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (zip: string) =>
    setPicked((current) =>
      current.includes(zip)
        ? current.filter((z) => z !== zip)
        : [...current, zip].slice(-2),
    );
  // Rows start closed, showing only the commute, the rent, and the score.
  const [opened, setOpened] = useState<string[]>([]);
  const toggleOpen = (zip: string) =>
    setOpened((current) =>
      current.includes(zip)
        ? current.filter((z) => z !== zip)
        : [...current, zip],
    );
  // Two ZIP codes can share a neighbourhood name, so the ZIP code is added when both are picked.
  const name = (zip: string) => {
    const found = rows.find((row) => row.area.zip === zip)?.area.name ?? zip;
    const shared =
      picked.length === 2 &&
      new Set(picked.map((z) => rows.find((r) => r.area.zip === z)?.area.name))
        .size === 1;
    return shared ? `${found} ${zip}` : found;
  };

  return (
    <>
      <ol className={styles.list}>
        {rows.map(({ area, groups }, index) => {
          const topic = (id: string) => area.topics.find((t) => t.id === id);
          const commute = topic("commute");
          const safety = topic("safety");
          const nearby = topic("neighborhood");
          const over: string[] = [];
          if (area.overBudget > 0)
            over.push(
              `${area.rentBasis === "listings" ? "The middle listing" : area.rentBasis === "estimate" ? "Estimated rent" : "Typical rent"} is $${area.overBudget.toLocaleString("en-US")} above your limit`,
            );
          if (area.overCommute > 0)
            over.push(
              `${over.length ? "the" : "The"} commute is ${area.overCommute} min over your longest trip`,
            );
          const selected = picked.includes(area.zip);
          const isOpen = opened.includes(area.zip);
          return (
            <li
              key={area.zip}
              className={`${styles.area} reveal`}
              style={{ "--i": index + 2 } as React.CSSProperties}
            >
              {/* The row is a button: it opens the grades, the links to listings, and "Add to compare". */}
              <h2 className={styles.areaHeading}>
                <button
                  type="button"
                  className={styles.areaHead}
                  aria-expanded={isOpen}
                  aria-controls={`area-${area.zip}`}
                  onClick={() => toggleOpen(area.zip)}
                >
                  <span className={styles.rank} aria-hidden="true">
                    {index + 1}
                  </span>
                  <span className={styles.areaText}>
                    <span className={styles.areaName}>
                      {area.name} <span className={styles.zip}>{area.zip}</span>
                    </span>
                    <span className={styles.facts}>
                      {commute?.status === "ok" && (
                        <span>
                          {commute.headline} by{" "}
                          {MODE_WORDS[area.commuteMode ?? criteria.modes[0]]}
                        </span>
                      )}
                      {area.rentBasis === "listings" && area.listings ? (
                        <span>
                          {plural(area.listings.count, "listing")} from $
                          {area.listings.from.toLocaleString("en-US")}
                        </span>
                      ) : (
                        <span>
                          ${area.rent.toLocaleString("en-US")}{" "}
                          {area.rentBasis === "estimate"
                            ? "est. rent"
                            : "typical rent"}
                        </span>
                      )}
                      {over.length > 0 && <span>near miss</span>}
                      {selected && <span>in compare</span>}
                    </span>
                  </span>
                  {area.score === null ? (
                    <span className={styles.areaScore}>–</span>
                  ) : (
                    <>
                      <span
                        aria-hidden="true"
                        className={`${styles.areaScore} count`}
                        style={
                          {
                            "--target": area.score,
                            "--i": index + 2,
                          } as React.CSSProperties
                        }
                      />
                      <span className="sr-only">
                        Scores {area.score} out of 100
                      </span>
                    </>
                  )}
                  <span
                    className={styles.chevron}
                    data-open={isOpen || undefined}
                  >
                    <Chevron size={16} />
                  </span>
                </button>
              </h2>
              {isOpen && (
                <div
                  id={`area-${area.zip}`}
                  className={`${styles.detail} fade`}
                >
                  <p className={styles.facts}>
                    <span>
                      Safety <Letter grade={safety?.grade ?? null} />
                    </span>
                    <span>
                      Nearby <Letter grade={nearby?.grade ?? null} />
                    </span>
                  </p>
                  {over.length > 0 && (
                    <p className={ui.small}>{over.join(" and ")}</p>
                  )}
                  {area.listings && area.listings.count === 0 && (
                    <p className={ui.small}>
                      No listing matches right now. The sites below may have
                      more.
                    </p>
                  )}
                  {area.listings && area.listings.count > 0 && (
                    <ul className={styles.homes}>
                      {area.listings.sample.map((home) => (
                        <li key={home.id}>
                          {/* Each listing opens Stoop's own report for that address, with its asking rent filled in. */}
                          <Link
                            href={reportHref(criteria.city, home.lookup, {
                              askingRent: home.rent,
                            })}
                          >
                            <span className={styles.homeRent}>
                              ${home.rent.toLocaleString("en-US")}
                            </span>
                            <span className={styles.homeAddress}>
                              {home.address}
                            </span>
                            <span className={styles.homeNote}>
                              {[
                                bedroomText(home.bedrooms),
                                listedText(home.daysOnMarket),
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </Link>
                        </li>
                      ))}
                      {area.listings.count > area.listings.sample.length && (
                        <li className={ui.small}>
                          and{" "}
                          {area.listings.count - area.listings.sample.length}{" "}
                          more
                        </li>
                      )}
                    </ul>
                  )}
                  {area.affordable.length > 0 && (
                    <>
                      <p className={styles.actions}>
                        <span className={styles.groupTitle}>
                          Income-restricted, taking applications
                        </span>
                      </p>
                      <ul className={styles.homes}>
                        {area.affordable.slice(0, 3).map((home) => (
                          <li key={home.id}>
                            <a href={home.url} target="_blank" rel="noreferrer">
                              <span className={styles.homeRent}>
                                {affordableRent(home)}
                              </span>
                              <span className={styles.homeAddress}>
                                {home.name}
                              </span>
                              <span className={styles.homeNote}>
                                {[
                                  AFFORDABLE_KIND[home.kind],
                                  home.applyBy &&
                                    `apply by ${shortDate(home.applyBy)}`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </a>
                          </li>
                        ))}
                        {area.affordable.length > 3 && (
                          <li className={ui.small}>
                            and {area.affordable.length - 3} more on the
                            city&apos;s portal
                          </li>
                        )}
                      </ul>
                    </>
                  )}
                  {groups.map((group) => (
                    <p key={group.title} className={styles.actions}>
                      <span className={styles.groupTitle}>{group.title}</span>
                      {group.links.map((link) => (
                        <a
                          key={link.label}
                          href={link.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {link.label}
                        </a>
                      ))}
                    </p>
                  ))}
                  <p className={styles.actions}>
                    <button
                      type="button"
                      className={styles.textButton}
                      aria-pressed={selected}
                      onClick={() => toggle(area.zip)}
                    >
                      {selected ? "Added to compare" : "Add to compare"}
                    </button>
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {picked.length > 0 && (
        <div className={`${ui.card} ${styles.compareBar} fade`} role="status">
          {picked.length === 1 ? (
            <span>
              <strong>{name(picked[0])}</strong> added. Pick one more area to
              compare.
            </span>
          ) : (
            <>
              <span>
                <strong>{name(picked[0])}</strong> and{" "}
                <strong>{name(picked[1])}</strong>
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
          <button
            type="button"
            className={styles.textButton}
            onClick={() => setPicked([])}
          >
            Clear
          </button>
        </div>
      )}
    </>
  );
}
