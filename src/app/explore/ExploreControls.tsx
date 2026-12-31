"use client";

// The criteria for the Explore page. Once there are results it collapses to one
// line, so the page is mostly the ranking; "Change" opens the full form again.

import { useState } from "react";
import AddressInput from "@/components/AddressInput";
import { formQuery, usePendingNavigation } from "@/components/NavForm";
import { Chevron } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { CITIES, CITY_ORDER } from "@/lib/cities/meta";
import {
  BEDROOM_LABELS,
  MAX_MINUTES_OPTIONS,
  STAY_OPTIONS,
  TRAVEL_MODES,
  isShortStay,
  stayLabel,
} from "@/lib/constants";
import {
  AREA_SORTS,
  criteriaQuery,
  modeWords,
  type AreaSort,
  type Criteria,
} from "@/lib/criteria";
import styles from "./explore.module.css";

export default function ExploreControls({
  criteria,
  hasResults,
}: {
  criteria: Criteria;
  hasResults: boolean;
}) {
  const [open, setOpen] = useState(!hasResults);
  const [pending, navigate] = usePendingNavigation();
  // What is missing from the form, said in the page's own words instead of doing nothing.
  const [problem, setProblem] = useState<string | null>(null);
  if (!open) {
    const parts = [CITIES[criteria.city].name];
    if (criteria.office)
      parts.push(
        criteria.office,
        `${criteria.maxMinutes} min by ${modeWords(criteria.modes)}`,
      );
    parts.push(
      BEDROOM_LABELS[criteria.bedrooms].toLowerCase(),
      criteria.rentMax
        ? `up to $${criteria.rentMax.toLocaleString("en-US")}`
        : "any rent",
    );
    if (isShortStay(criteria.stayMonths))
      parts.push(stayLabel(criteria.stayMonths).toLowerCase());
    return (
      <div className={styles.controls} data-pending={pending || undefined}>
        <div className={styles.summary}>
          <p className={styles.summaryText}>{parts.join(" · ")}</p>
          <button
            type="button"
            className={styles.textButton}
            onClick={() => setOpen(true)}
          >
            Change
          </button>
          <div className={styles.tools}>
            <label className={styles.sort}>
              <span className={ui.muted}>Sort</span>
              <span className={styles.sortSelect}>
                <select
                  value={criteria.sort}
                  disabled={pending}
                  onChange={(event) =>
                    navigate(
                      `/explore?${criteriaQuery({ ...criteria, sort: event.target.value as AreaSort })}`,
                    )
                  }
                >
                  {AREA_SORTS.filter(
                    (option) => option.id !== "commute" || criteria.office,
                  ).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <Chevron />
              </span>
            </label>
            <label className={styles.nearMisses}>
              <input
                type="checkbox"
                checked={!criteria.strict}
                disabled={pending}
                onChange={() =>
                  navigate(
                    `/explore?${criteriaQuery({ ...criteria, strict: !criteria.strict })}`,
                  )
                }
              />
              Include near misses
            </label>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.controls} data-pending={pending || undefined}>
      <form
        action="/explore"
        className={styles.form}
        onChange={() => setProblem(null)}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const office = String(data.get("office") ?? "").trim();
          const rent = String(data.get("rent") ?? "").replace(/[$,\s]/g, "");
          if (!office && !rent) {
            setProblem("Enter an office address, a rent limit, or both");
            return;
          }
          if (rent && !(Number(rent) > 0)) {
            setProblem("Enter the rent limit as a number, like 3500");
            return;
          }
          if (office && data.getAll("mode").length === 0) {
            setProblem("Pick at least one way you travel");
            return;
          }
          if (pending) return;
          navigate(`/explore?${formQuery(event.currentTarget)}`);
        }}
      >
        <input
          type="hidden"
          name="limits"
          value={criteria.strict ? "hard" : "flexible"}
        />
        {criteria.sort !== "match" && (
          <input type="hidden" name="sort" value={criteria.sort} />
        )}
        <div className={styles.row}>
          <label className={ui.field} style={{ flex: "0 1 170px" }}>
            City
            <span className={ui.selectWrap}>
              <select name="city" defaultValue={criteria.city}>
                {CITY_ORDER.map((id) => (
                  <option key={id} value={id}>
                    {CITIES[id].name}
                  </option>
                ))}
              </select>
              <Chevron size={16} />
            </span>
          </label>
          <div className={ui.field} style={{ flex: "1 1 220px" }}>
            <label htmlFor="explore-office">Office address</label>
            <AddressInput
              id="explore-office"
              className={ui.input}
              name="office"
              defaultValue={criteria.office}
            />
          </div>
        </div>
        <div className={styles.row} style={{ alignItems: "flex-end" }}>
          <fieldset className={ui.fieldset} style={{ flex: "1 1 260px" }}>
            <legend className={ui.legendLabel}>Ways you travel</legend>
            <div className={ui.segmented}>
              {TRAVEL_MODES.map((mode) => (
                <label key={mode.id} className={ui.segment}>
                  <input
                    type="checkbox"
                    name="mode"
                    value={mode.id}
                    defaultChecked={criteria.modes.includes(mode.id)}
                  />
                  <span>{mode.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className={ui.field} style={{ flex: "0 1 116px" }}>
            Longest trip
            <span className={ui.selectWrap}>
              <select name="max" defaultValue={criteria.maxMinutes}>
                {MAX_MINUTES_OPTIONS.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} min
                  </option>
                ))}
              </select>
              <Chevron size={16} />
            </span>
          </label>
        </div>
        <div className={styles.row} style={{ alignItems: "flex-end" }}>
          <label className={ui.field} style={{ flex: "1 1 130px" }}>
            Bedrooms
            <span className={ui.selectWrap}>
              <select name="beds" defaultValue={criteria.bedrooms}>
                {BEDROOM_LABELS.map((label, index) => (
                  <option key={label} value={index}>
                    {label}
                  </option>
                ))}
              </select>
              <Chevron size={16} />
            </span>
          </label>
          <label className={ui.field} style={{ flex: "1 1 150px" }}>
            Length of stay
            <span className={ui.selectWrap}>
              <select name="stay" defaultValue={criteria.stayMonths}>
                {STAY_OPTIONS.map((option) => (
                  <option key={option.months} value={option.months}>
                    {option.label}
                  </option>
                ))}
              </select>
              <Chevron size={16} />
            </span>
          </label>
          <label className={ui.field} style={{ flex: "0 1 116px" }}>
            Rent up to
            <input
              className={`${ui.input} ${ui.mono}`}
              name="rent"
              inputMode="numeric"
              placeholder="$"
              defaultValue={criteria.rentMax ?? ""}
            />
          </label>
          <button
            type="submit"
            className={ui.button}
            style={{ height: 44 }}
            aria-busy={pending || undefined}
          >
            {pending ? "Finding areas…" : "Find areas"}
          </button>
          {hasResults && (
            <button
              type="button"
              className={styles.textButton}
              style={{ height: 44 }}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          )}
        </div>
        {problem && (
          <p role="alert" className={`${styles.formProblem} fade`}>
            {problem}
          </p>
        )}
      </form>
    </div>
  );
}
