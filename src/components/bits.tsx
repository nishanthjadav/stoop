// Small presentational pieces used on every page. Safe to import from browser components.

import Form from "next/form";
import { CITIES, CITY_ORDER } from "@/lib/cities/meta";
import { isLowGrade } from "@/lib/scoring";
import type { CityId } from "@/lib/types";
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

export function CitySelect({
  name = "city",
  value,
  onChange,
}: {
  name?: string;
  value: CityId;
  onChange?: (city: CityId) => void;
}) {
  return (
    <label className={styles.searchCity}>
      <span className="sr-only">City</span>
      <select
        name={name}
        defaultValue={value}
        onChange={onChange ? (event) => onChange(event.target.value as CityId) : undefined}
      >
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

/** City and address in one bar. Submitting goes to the report for that address. */
export function SearchBar({
  city,
  address = "",
  large = false,
  placeholder = "Street address",
  onCityChange,
}: {
  city: CityId;
  address?: string;
  large?: boolean;
  placeholder?: string;
  /** Called when the city dropdown changes. Only usable from a browser component. */
  onCityChange?: (city: CityId) => void;
}) {
  return (
    <Form action="/report" className={large ? styles.searchLarge : styles.search}>
      <CitySelect value={city} onChange={onCityChange} />
      <span aria-hidden="true" className={styles.divider} />
      <label style={{ flex: 1, minWidth: 0, display: "flex" }}>
        <span className="sr-only">Address</span>
        <input
          className={styles.searchInput}
          type="text"
          name="address"
          defaultValue={address}
          placeholder={placeholder}
          autoComplete="off"
          maxLength={200}
          required
        />
      </label>
      <button type="submit" className={styles.searchButton}>
        Look up
      </button>
    </Form>
  );
}
