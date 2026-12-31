"use client";

import { startTransition, useActionState, useState } from "react";
import { saveProfileAction, type ProfileState } from "@/app/actions";
import AddressInput from "@/components/AddressInput";
import { Chevron } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { CITIES, CITY_ORDER } from "@/lib/cities/meta";
import {
  BEDROOM_LABELS,
  MAX_MINUTES_OPTIONS,
  MAX_PRIORITIES,
  STAY_OPTIONS,
  TOPIC_IDS,
  TRAVEL_MODES,
} from "@/lib/constants";
import type { Profile, TopicId } from "@/lib/types";
import styles from "./profile.module.css";

const INITIAL: ProfileState = { status: "idle" };

const PRIORITY_LABELS: Record<TopicId, string> = {
  commute: "Commute",
  rent: "Rent",
  safety: "Safety",
  neighborhood: "Neighborhood",
  light: "View and light",
  noise: "Noise",
  building: "Building",
  coming: "What's coming",
};


export default function ProfileForm({ profile }: { profile: Profile }) {
  const [state, action, pending] = useActionState(saveProfileAction, INITIAL);
  const [priorities, setPriorities] = useState<TopicId[]>(profile.priorities);
  // When the saved profile changes, the fields are rebuilt from it (see the form's key)
  // and the ticked priorities follow. The "Saved" message lives here, outside the rebuilt
  // form, so it survives the save that caused the rebuild.
  const saved = JSON.stringify(profile);
  const [shown, setShown] = useState(saved);
  if (shown !== saved) {
    setShown(saved);
    setPriorities(profile.priorities);
  }
  const full = priorities.length >= MAX_PRIORITIES;

  const toggle = (id: TopicId) =>
    setPriorities((current) =>
      current.includes(id)
        ? current.filter((p) => p !== id)
        : current.length < MAX_PRIORITIES
          ? [...current, id]
          : current,
    );

  return (
    // Submitted by hand rather than through `action=`, because React clears a form after an
    // action runs and that would visually undo the choices the user just saved.
    <form
      key={saved}
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Commute</h2>
        <div className={styles.sectionBody}>
          <div className={styles.row}>
            <label className={ui.field} style={{ flex: "0 1 170px" }}>
              Office city
              <span className={ui.selectWrap}>
                <select name="officeCity" defaultValue={profile.officeCity}>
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
              <label htmlFor="profile-office">Office address</label>
              <AddressInput
                id="profile-office"
                className={ui.input}
                name="officeAddress"
                defaultValue={profile.officeAddress ?? ""}
                cityField="officeCity"
              />
            </div>
          </div>
          <div className={styles.row}>
            <fieldset className={styles.fieldset} style={{ flex: "1 1 280px" }}>
              <legend className={styles.legendLabel}>Ways you travel</legend>
              <div className={ui.segmented}>
                {TRAVEL_MODES.map((mode) => (
                  <label key={mode.id} className={ui.segment}>
                    <input
                      type="checkbox"
                      name="travelMode"
                      value={mode.id}
                      defaultChecked={profile.travelModes.includes(mode.id)}
                    />
                    <span>{mode.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className={ui.field} style={{ flex: "0 1 130px" }}>
              Longest trip
              <span className={ui.selectWrap}>
                <select name="maxMinutes" defaultValue={profile.maxMinutes}>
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
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Home</h2>
        <div className={styles.sectionBody}>
          <div className={styles.row}>
            <label className={ui.field} style={{ flex: "1 1 110px" }}>
              Rent from
              <input
                className={`${ui.input} ${ui.mono}`}
                name="rentMin"
                inputMode="numeric"
                placeholder="$"
                defaultValue={profile.rentMin ?? ""}
              />
            </label>
            <label className={ui.field} style={{ flex: "1 1 110px" }}>
              Rent up to
              <input
                className={`${ui.input} ${ui.mono}`}
                name="rentMax"
                inputMode="numeric"
                placeholder="$"
                defaultValue={profile.rentMax ?? ""}
              />
            </label>
            <label className={ui.field} style={{ flex: "1 1 130px" }}>
              Bedrooms
              <span className={ui.selectWrap}>
                <select name="bedrooms" defaultValue={profile.bedrooms}>
                  {BEDROOM_LABELS.map((label, index) => (
                    <option key={label} value={index}>
                      {label}
                    </option>
                  ))}
                </select>
                <Chevron size={16} />
              </span>
            </label>
            <label className={ui.field} style={{ flex: "1 1 160px" }}>
              Length of stay
              <span className={ui.selectWrap}>
                <select name="stayMonths" defaultValue={profile.stayMonths}>
                  {STAY_OPTIONS.map((option) => (
                    <option key={option.months} value={option.months}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <Chevron size={16} />
              </span>
            </label>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Priorities</h2>
        <fieldset className={`${styles.fieldset} ${styles.sectionBody}`}>
          <legend className={styles.legendLabel}>
            Pick up to {MAX_PRIORITIES}. They count double in the overall score.
          </legend>
          <div className={styles.pills}>
            {TOPIC_IDS.map((id) => {
              const checked = priorities.includes(id);
              return (
                <label key={id} className={styles.pill} data-disabled={!checked && full ? "" : undefined}>
                  <input
                    type="checkbox"
                    name="priorities"
                    value={id}
                    checked={checked}
                    disabled={!checked && full}
                    onChange={() => toggle(id)}
                  />
                  <span>{PRIORITY_LABELS[id]}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Alerts</h2>
        <div className={styles.sectionBody}>
          <label className={styles.check}>
            <input type="checkbox" name="alerts" defaultChecked={profile.alerts} />
            Email me when a saved address changes, such as a new building permit
          </label>
          <p className={ui.small}>Your choice is saved now. Alert emails are not being sent yet.</p>
        </div>
      </section>

      <div className={styles.footer}>
        <button type="submit" className={ui.button} disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        {state.status === "saved" && (
          <span role="status" className={ui.muted}>
            Saved. New reports use these settings.
          </span>
        )}
        {state.status === "error" && (
          <span role="alert" style={{ color: "var(--warn)" }}>
            {state.message}
          </span>
        )}
      </div>
    </form>
  );
}
