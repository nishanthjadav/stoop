import Link from "next/link";
import { connection } from "next/server";
import { Header } from "@/components/Header";
import MapPanel, { type MapPin } from "@/components/MapPanel";
import PagePending, { FreshSuspense } from "@/components/PagePending";
import StreetScene from "@/components/StreetScene";
import ui from "@/components/ui.module.css";
import { currentUser } from "@/lib/auth";
import { CITIES } from "@/lib/cities/meta";
import { reachKm } from "@/lib/commute";
import {
  BEDROOM_LABELS,
  DEFAULT_PROFILE,
  isShortStay,
  stayLabel,
} from "@/lib/constants";
import { listingLinks } from "@/lib/listings/links";
import { modeWords, parseCriteria, type Criteria } from "@/lib/criteria";
import { getProfile } from "@/lib/profile";
import { TOPIC_NOUN, listWords } from "@/lib/scoring";
import {
  areaOutlines,
  resolveOffice,
  suggestAreas,
  type Suggestions,
} from "@/lib/suggest";
import AreaList from "./AreaList";
import ExploreControls from "./ExploreControls";
import styles from "./explore.module.css";

export const metadata = { title: "Explore · Stoop" };

export default function ExplorePage(props: PageProps<"/explore">) {
  return (
    // The office and budget come from the URL or the signed-in profile, so the ranking is
    // worked out at request time and streams in behind this placeholder.
    <FreshSuspense
      on={[
        "city",
        "office",
        "mode",
        "max",
        "rent",
        "beds",
        "stay",
        "limits",
        "sort",
      ]}
      fallback={
        <PagePending
          splitWhen={[["office"], ["rent"]]}
          note="Ranking areas on rent and commute, then grading the best on safety and what's nearby…"
        />
      }
    >
      <ExploreLoader searchParams={props.searchParams} />
    </FreshSuspense>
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
      modes: criteria.modes,
      maxMinutes: criteria.maxMinutes,
      rentMax: criteria.rentMax,
      bedrooms: criteria.bedrooms,
      stayMonths: criteria.stayMonths,
      priorities: profile.priorities,
      strict: criteria.strict,
      sort: criteria.sort,
    });
  }
  const areas = suggestions?.areas ?? [];
  const outlines = areas.length
    ? await areaOutlines(areas.map((a) => a.zip))
    : null;

  // Short-stay sites need a move-in date; the links use the first of next month. Today's

  // date is only meaningful for a real visit, so wait for one before reading the clock.

  await connection();

  const today = new Date();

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
      <div className={`${ui.single} ${ui.street}`}>
        <Header current="explore" />
        <main className={ui.columnCentered}>
          <h1 className={`${ui.display} reveal`}>
            Find areas that fit your commute and rent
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
        <StreetScene />
      </div>
    );
  }

  return (
    <div className={ui.split}>
      <div className={ui.content}>
        <Header current="explore" />
        <h1 className={`${styles.heading} reveal`}>
          {heading(criteria, suggestions!)}
        </h1>

        {controls}

        {suggestions && suggestions.listingProblems.length > 0 && (
          <p className={ui.notice}>
            {suggestions.listingProblems.join(" ")}{" "}
            {suggestions.listingSources.length === 0 &&
              "Areas are judged on estimated rent instead."}
          </p>
        )}
        {isShortStay(criteria.stayMonths) && (
          <p className={ui.notice}>
            For a stay of {stayLabel(criteria.stayMonths).toLowerCase()}, most
            standard listings will not fit: they expect a year. Open an area for
            sublet and short-stay sites first. Short stays usually cost more
            than the rent shown.
          </p>
        )}
        {suggestions?.relaxed &&
          criteria.rentMax &&
          suggestions.listingSources.length === 0 && (
            <p className={ui.notice}>
              No area&apos;s estimated rent for a{" "}
              {BEDROOM_LABELS[criteria.bedrooms].toLowerCase()} is within $
              {criteria.rentMax.toLocaleString("en-US")} a month, so the closest
              areas are shown. Individual homes list below the estimate, so the
              listing sites are still worth a look.
            </p>
          )}
        {suggestions?.relaxed &&
          criteria.rentMax &&
          suggestions.listingSources.length > 0 && (
            <p className={ui.notice}>
              No {BEDROOM_LABELS[criteria.bedrooms].toLowerCase()} is listed
              within ${criteria.rentMax.toLocaleString("en-US")} a month inside
              your commute right now, so the closest areas are shown.
            </p>
          )}

        <AreaList
          rows={areas.map((area) => ({
            area,
            groups: listingLinks(
              criteria.city,
              area,
              {
                rentMax: criteria.rentMax,
                bedrooms: criteria.bedrooms,
                stayMonths: criteria.stayMonths,
              },
              today,
            ),
          }))}
          criteria={criteria}
        />
        <p className={ui.small}>
          {suggestions && suggestions.listingSources.length > 0 ? (
            <>
              Listings are from{" "}
              {suggestions.listingSources.map((source, index) => (
                <span key={source.name}>
                  {index > 0 && " and "}
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.name}
                  </a>
                </span>
              ))}
              , checked once a day
              {suggestions.listingsTruncated
                ? "; there were more than could be fetched, so counts are a minimum"
                : ""}
              . An area with none is judged on an estimate for that size, from
              Zillow and census data.
            </>
          ) : (
            <>
              Rent is an estimate for a{" "}
              {BEDROOM_LABELS[criteria.bedrooms].toLowerCase()}: Zillow&apos;s
              typical asking rent for the ZIP code, scaled by how that size
              compares with all sizes there in census data. Individual homes
              list above and below it.
            </>
          )}{" "}
          {suggestions?.commuteRouted ? (
            <>
              Commute times are real routes and timetables for a weekday
              morning, from{" "}
              <a
                href="https://transitous.org/sources/"
                target="_blank"
                rel="noreferrer"
              >
                Transitous
              </a>
              .
            </>
          ) : (
            "The commute is estimated from distance."
          )}{" "}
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
                  radiusM: reachKm(criteria.maxMinutes, criteria.modes) * 1000,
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
                minutes by {modeWords(criteria.modes)}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The count, and nothing else: the line under it already lists the criteria. */
function heading(criteria: Criteria, suggestions: Suggestions): string {
  if (suggestions.relaxed) return "No area fits, so these come closest";
  const count = `${suggestions.fitting} of ${suggestions.total} areas fit`;
  return criteria.strict ? count : `${count}, plus near misses`;
}
