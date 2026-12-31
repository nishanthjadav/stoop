// Small presentational pieces used on every page. Safe to import from browser components.

import { ViewTransition } from "react";
import { CITIES, CITY_ORDER } from "@/lib/cities/meta";
import { isLowGrade } from "@/lib/scoring";
import type { CityId } from "@/lib/types";
import AddressInput from "./AddressInput";
import NavForm from "./NavForm";
import styles from "./ui.module.css";

export function Chevron({ size = 14 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function Check() {
  return (
    <svg
      role="img"
      aria-label="Better"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flex: "none" }}
    >
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

/** A letter grade in a small outlined box. Low grades are drawn in the warning color. */
export function Grade({ grade }: { grade: string | null }) {
  if (!grade) return <span className={styles.chipNone}>–</span>;
  return <span className={isLowGrade(grade) ? styles.chipLow : styles.chip}>{grade}</span>;
}

export function CitySelect({ name = "city", value }: { name?: string; value: CityId }) {
  return (
    <label className={styles.searchCity}>
      <span className="sr-only">City</span>
      <select name={name} defaultValue={value}>
        {CITY_ORDER.map((id) => (
          <option key={id} value={id}>
            {CITIES[id].name}
          </option>
        ))}
      </select>
      <span className={styles.chevron}>
        <Chevron />
      </span>
    </label>
  );
}

/**
 * City and address in one bar. Submitting, or picking a suggestion, goes to the report for
 * that address. The bar keeps one identity across pages, so going from the home page to a
 * report it glides from the middle of the page to the top instead of being swapped.
 */
export function SearchBar({
  city,
  address = "",
  large = false,
  placeholder = "Street address",
}: {
  city: CityId;
  address?: string;
  large?: boolean;
  placeholder?: string;
}) {
  return (
    <ViewTransition name="address-search" share="search-morph" default="none">
      <NavForm
        action="/report"
        className={large ? styles.searchLarge : styles.search}
        submit="Look up"
        pending="Looking up…"
        buttonClassName={styles.searchButton}
      >
        <CitySelect value={city} />
        <span aria-hidden="true" className={styles.divider} />
        <AddressInput
          className={styles.searchInput}
          name="address"
          defaultValue={address}
          placeholder={placeholder}
          ariaLabel="Address"
          anchor="bar"
          submitOnPick
          required
        />
      </NavForm>
    </ViewTransition>
  );
}
