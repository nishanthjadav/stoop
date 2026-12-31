import Link from "next/link";
import { Suspense } from "react";
import { Header } from "@/components/Header";
import MapPanel, { type MapPin } from "@/components/MapPanel";
import PagePending from "@/components/PagePending";
import ui from "@/components/ui.module.css";
import { currentUser } from "@/lib/auth";
import { CITIES } from "@/lib/cities/meta";
import { reachKm } from "@/lib/commute";
import { DEFAULT_PROFILE } from "@/lib/constants";
import { MODE_WORDS, parseCriteria, type Criteria } from "@/lib/criteria";
import { getProfile } from "@/lib/profile";
import { TOPIC_NOUN, listWords } from "@/lib/scoring";
import {
  areaOutlines,
  listingLinks,
  resolveOffice,
  suggestAreas,
  type Suggestions,
} from "@/lib/suggest";
import { formatDollars } from "@/lib/util";
import AreaList from "./AreaList";
import ExploreControls from "./ExploreControls";
import styles from "./explore.module.css";

export const metadata = { title: "Explore · Stoop" };

export default function ExplorePage(props: PageProps<"/explore">) {
  return (
    // The office and budget come from the URL or the signed-in profile, so the ranking is
    // worked out at request time and streams in behind this placeholder.
    <Suspense
      fallback={
        <PagePending
          splitWhen={[["office"], ["rent"]]}
          note="Ranking areas on rent and commute, then grading the best on safety and what's nearby…"
        />
      }
    >
      <ExploreLoader searchParams={props.searchParams} />
    </Suspense>
  );
}

async function ExploreLoader({
  searchParams,
}: Pick<PageProps<"/explore">, "searchParams">) {
  const params = await searchParams;
  const user = await currentUser();
  const profile = user ? await getProfile(user.id) : DEFAULT_PROFILE;
  const criteria = parseCriteria(params, profile);
  const cityName = CITIES[criteria.city].name;
  const ready = criteria.office !== "" || criteria.rentMax !== null;

  const { office, problem } = ready
    ? await resolveOffice(criteria.city, criteria.office, profile)
    : { office: null, problem: null };

  let suggestions: Suggestions | null = null;
  if (ready && !problem) {
    suggestions = await suggestAreas({
      city: criteria.city,
      office,
      mode: criteria.mode,
      maxMinutes: criteria.maxMinutes,
      rentMax: criteria.rentMax,
      priorities: profile.priorities,
      strict: criteria.strict,
    });
  }
  const areas = suggestions?.areas ?? [];
  const outlines = areas.length
    ? await areaOutlines(areas.map((a) => a.zip))
    : null;

  const pins: MapPin[] = areas.map((area, index) => ({
    kind: "letter",
    text: String(index + 1),
    lat: area.lat,
    lng: area.lng,
    title: `${area.name}, ${area.zip}`,
  }));
  if (office)
    pins.push({
      kind: "office",
      lat: office.lat,
      lng: office.lng,
      title: "Your office",
    });

  // The criteria as a form. Keyed on them so it is rebuilt, not left showing stale choices, when they change.
  const controls = (
    <ExploreControls
      key={JSON.stringify(criteria)}
      criteria={criteria}
      hasResults={areas.length > 0}
    />
  );

  // With no areas there is nothing to plot, so the page is the question on its own.
  if (areas.length === 0) {
    return (
      <div className={ui.single}>
        <Header current="explore" />
        <main className={ui.columnCentered}>
          <h1 className={`${ui.display} reveal`}>
            Enter where you work and what you can pay to see which areas fit.
          </h1>
          {problem && (
            <p className={ui.error} role="alert">
              {problem}
            </p>
          )}
          {suggestions && (
            <p className={ui.notice}>
              No {cityName} ZIP codes with rent figures were found. Try another
              city.
            </p>
          )}
          <div className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
            {controls}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={ui.split}>
      <div className={ui.content}>
        <Header current="explore" />
        <h1 className={`${styles.heading} reveal`}>
          {heading(criteria, suggestions, cityName, Boolean(office))}
        </h1>

        {controls}

        <AreaList
          rows={areas.map((area) => ({
            area,
            links: listingLinks(criteria.city, area.zip, criteria.rentMax),
          }))}
          criteria={criteria}
        />
        <p className={ui.small}>
          Ranked on Zillow rent and a commute estimated from distance, then
          graded on safety and what&apos;s nearby around the middle of each ZIP
          code. Stoop holds no listings, so each area links to current ones
          elsewhere.{" "}
          {profile.priorities.length > 0 ? (
            <>
              Weighted toward{" "}
              {listWords(profile.priorities.map((id) => TOPIC_NOUN[id]))}, from
              your profile.
            </>
          ) : (
            <>
              <Link href={user ? "/profile" : "/sign-in"}>
                {user
                  ? "Set priorities in your profile"
                  : "Sign in to weight the ranking by what matters to you"}
              </Link>
              .
            </>
          )}
        </p>
      </div>

      <div className={ui.panel}>
        <MapPanel
          center={office ?? areas[0] ?? CITIES[criteria.city].center}
          zoom={11.5}
          pins={pins}
          fitPins
          areas={outlines}
          circle={
            office
              ? {
                  ...office,
                  radiusM: reachKm(criteria.maxMinutes, criteria.mode) * 1000,
                }
              : undefined
          }
        />
        <div className={`${ui.card} ${styles.legend}`}>
          <span>
            <i className={styles.keyArea}>1</i> Suggested area, by rank
          </span>
          {office && (
            <>
              <span>
                <i className={styles.keyOffice} /> Your office
              </span>
              <span>
                <i className={styles.keyReach} /> Roughly {criteria.maxMinutes}{" "}
                minutes by {MODE_WORDS[criteria.mode]}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function heading(
  criteria: Criteria,
  suggestions: Suggestions | null,
  cityName: string,
  hasOffice: boolean,
): string {
  if (!suggestions) return "";
  const limits: string[] = [];
  if (hasOffice)
    limits.push(
      `a ${criteria.maxMinutes}-minute commute by ${MODE_WORDS[criteria.mode]}`,
    );
  if (criteria.rentMax)
    limits.push(`${formatDollars(criteria.rentMax)} a month`);
  const fit = limits.length ? listWords(limits) : "your limits";
  if (suggestions.relaxed)
    return `No ${cityName} area fits ${fit}, so these come closest.`;
  const count = `${suggestions.fitting} of ${suggestions.total} ${cityName} areas fit ${fit}`;
  return criteria.strict ? `${count}.` : `${count}; near misses are included.`;
}
