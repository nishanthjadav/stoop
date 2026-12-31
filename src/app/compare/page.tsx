import Link from "next/link";
import AddressInput from "@/components/AddressInput";
import { Header } from "@/components/Header";
import NavForm from "@/components/NavForm";
import MapPanel, { type MapPin } from "@/components/MapPanel";
import PagePending, { FreshSuspense } from "@/components/PagePending";
import { Check, CitySelect, Grade } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { currentUser } from "@/lib/auth";
import { CITIES } from "@/lib/cities/meta";
import { DEFAULT_PROFILE, TOPIC_IDS } from "@/lib/constants";
import { criteriaQuery, parseCriteria } from "@/lib/criteria";
import { compareHref, first, parseCity, reportHref } from "@/lib/params";
import { getProfile, listSaved, type SavedAddress } from "@/lib/profile";
import { buildReport } from "@/lib/report";
import { TOPIC_NOUN, listWords } from "@/lib/scoring";
import {
  areaOutlines,
  gradeAreas,
  resolveOffice,
  type AreaSuggestion,
} from "@/lib/suggest";
import { TOPIC_TITLES } from "@/lib/topics";
import type { CityId, Profile, Report, Topic, UnitSettings } from "@/lib/types";
import styles from "./compare.module.css";

export const metadata = { title: "Compare · Stoop" };

// Two grades this many points apart count as a real difference (about one grade step).
const MEANINGFUL_GAP = 8;

export default function ComparePage(props: PageProps<"/compare">) {
  return (
    <FreshSuspense
      on={["a", "ac", "b", "bc", "az", "bz"]}
      fallback={
        <PagePending
          splitWhen={[
            ["a", "b"],
            ["az", "bz"],
          ]}
          note="Building both reports…"
          wide
        />
      }
    >
      <CompareLoader searchParams={props.searchParams} />
    </FreshSuspense>
  );
}

const NO_UNIT: UnitSettings = { floor: null, facing: null, askingRent: null };

function unitFor(
  saved: SavedAddress[],
  city: CityId,
  address: string,
): UnitSettings {
  const match = saved.find((s) => s.city === city && s.address === address);
  return match
    ? { floor: match.floor, facing: match.facing, askingRent: match.askingRent }
    : NO_UNIT;
}

async function CompareLoader({
  searchParams,
}: Pick<PageProps<"/compare">, "searchParams">) {
  const params = await searchParams;
  const a = { city: parseCity(params.ac), address: first(params.a) };
  const b = { city: parseCity(params.bc), address: first(params.b) };

  const user = await currentUser();
  const [profile, saved] = user
    ? await Promise.all([getProfile(user.id), listSaved(user.id)])
    : [DEFAULT_PROFILE, [] as SavedAddress[]];

  // Two areas picked on the Explore page arrive as ZIP codes.
  const zipA = first(params.az).replace(/\D/g, "").slice(0, 5);
  const zipB = first(params.bz).replace(/\D/g, "").slice(0, 5);
  if (zipA && zipB)
    return (
      <AreaCompare params={params} profile={profile} zips={[zipA, zipB]} />
    );

  if (!a.address || !b.address) {
    return <Chooser a={a} b={b} saved={saved} />;
  }

  const [resultA, resultB] = await Promise.all([
    buildReport(a.city, a.address, unitFor(saved, a.city, a.address), profile),
    buildReport(b.city, b.address, unitFor(saved, b.city, b.address), profile),
  ]);
  if (!resultA.ok || !resultB.ok) {
    const problem = !resultA.ok
      ? resultA.message
      : !resultB.ok
        ? resultB.message
        : "";
    return <Chooser a={a} b={b} saved={saved} problem={problem} />;
  }

  const reportA = resultA.report;
  const reportB = resultB.report;
  if (
    reportA.geo.city === reportB.geo.city &&
    reportA.geo.label === reportB.geo.label
  ) {
    return (
      <Chooser
        a={a}
        b={b}
        saved={saved}
        problem="Those are the same address. Change one of them to compare."
      />
    );
  }
  const office =
    profile.officeLat !== null && profile.officeLng !== null
      ? { lat: profile.officeLat, lng: profile.officeLng }
      : null;
  const pins: MapPin[] = [
    {
      kind: "letter",
      text: "A",
      lat: reportA.geo.lat,
      lng: reportA.geo.lng,
      title: reportA.geo.label,
    },
    {
      kind: "letter",
      text: "B",
      lat: reportB.geo.lat,
      lng: reportB.geo.lng,
      title: reportB.geo.label,
    },
  ];
  if (office) pins.push({ kind: "office", ...office, title: "Your office" });

  const rows = TOPIC_IDS.map((id) => {
    const topicA = reportA.topics.find((t) => t.id === id)!;
    const topicB = reportB.topics.find((t) => t.id === id)!;
    const bothGraded = topicA.score !== null && topicB.score !== null;
    const gap = bothGraded ? topicA.score! - topicB.score! : 0;
    return {
      id,
      topicA,
      topicB,
      gap,
      differs: bothGraded && Math.abs(gap) >= MEANINGFUL_GAP,
    };
  });
  const differing = rows
    .filter((r) => r.differs)
    .sort((x, y) => Math.abs(y.gap) - Math.abs(x.gap));
  const similar = rows.filter((r) => !r.differs);

  return (
    <div className={ui.split}>
      <div className={ui.contentWide}>
        <Header current="compare" />
        <h1 className={`${styles.heading} reveal`}>
          {headline(
            { name: reportA.geo.label, score: reportA.overall },
            { name: reportB.geo.label, score: reportB.overall },
            differing,
          )}
        </h1>

        <div
          className={`${styles.scroll} reveal`}
          style={{ "--i": 2 } as React.CSSProperties}
        >
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col" className={styles.groupLabel}>
                  {differing.length > 0 ? "Where they differ" : "Topic"}
                </th>
                <AddressHead
                  letter="A"
                  report={reportA}
                  leads={(reportA.overall ?? 0) >= (reportB.overall ?? 0)}
                />
                <AddressHead
                  letter="B"
                  report={reportB}
                  leads={(reportB.overall ?? 0) >= (reportA.overall ?? 0)}
                />
              </tr>
            </thead>
            <tbody>
              {(differing.length > 0 ? differing : similar).map((row) => (
                <tr key={row.id}>
                  <th scope="row" className={styles.rowLabel}>
                    {TOPIC_TITLES[row.id]}
                  </th>
                  <Cell
                    topic={row.topicA}
                    better={row.differs && row.gap > 0}
                    dim={row.differs && row.gap < 0}
                  />
                  <Cell
                    topic={row.topicB}
                    better={row.differs && row.gap < 0}
                    dim={row.differs && row.gap > 0}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {differing.length > 0 && similar.length > 0 && (
          <div
            className={`${styles.scroll} reveal`}
            style={{ "--i": 4 } as React.CSSProperties}
          >
            <table className={styles.tableQuiet}>
              <thead>
                <tr>
                  <th scope="col" className={styles.groupLabel}>
                    About the same
                  </th>
                  <th scope="col" className={styles.empty}>
                    <br />
                  </th>
                  <th scope="col" className={styles.empty}>
                    <br />
                  </th>
                </tr>
              </thead>
              <tbody>
                {similar.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className={styles.rowLabel}>
                      {TOPIC_TITLES[row.id]}
                    </th>
                    <Cell topic={row.topicA} dim />
                    <Cell topic={row.topicB} dim />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className={ui.small}>
          <Link href={compareHref()}>Compare two other addresses</Link>
        </p>
      </div>

      <div className={ui.panelNarrow}>
        <MapPanel
          center={reportA.geo}
          pins={pins}
          fitPins
          lines={
            office
              ? [
                  { from: reportA.geo, to: office },
                  { from: reportB.geo, to: office, dashed: true },
                ]
              : []
          }
        />
        {office && (
          <div className={`${ui.card} ${styles.legend}`}>
            <span>
              <i className={styles.keySolid} /> A to your office
            </span>
            <span>
              <i className={styles.keyDashed} /> B to your office
            </span>
            <span>
              <i className={styles.keyOffice} /> Your office
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

interface Scored {
  name: string;
  score: number | null;
}

function headline(
  a: Scored,
  b: Scored,
  differing: { id: Topic["id"]; gap: number }[],
): string {
  if (a.score === null || b.score === null) {
    return "There isn't enough data to score both of these";
  }
  const aLeads = a.score >= b.score;
  const leader = aLeads ? a : b;
  const high = Math.max(a.score, b.score);
  const low = Math.min(a.score, b.score);
  const wins = differing
    .filter((row) => (aLeads ? row.gap > 0 : row.gap < 0))
    .slice(0, 3)
    .map((row) => TOPIC_NOUN[row.id]);
  if (high === low) {
    const topics = differing.slice(0, 3).map((row) => TOPIC_NOUN[row.id]);
    return topics.length
      ? `Both score ${high}, but they differ on ${listWords(topics)}`
      : `Both score ${high}, with no topic far apart`;
  }
  const reason = wins.length ? `, on ${listWords(wins)}` : "";
  return `${leader.name} leads ${high} to ${low}${reason}`;
}

/** Split two sets of topics into the rows that really differ (largest gap first) and the rest. */
function compareRows(topicsA: Topic[], topicsB: Topic[], ids: Topic["id"][]) {
  const rows = ids.map((id) => {
    const topicA = topicsA.find((t) => t.id === id)!;
    const topicB = topicsB.find((t) => t.id === id)!;
    const bothGraded = topicA.score !== null && topicB.score !== null;
    const gap = bothGraded ? topicA.score! - topicB.score! : 0;
    return {
      id,
      topicA,
      topicB,
      gap,
      differs: bothGraded && Math.abs(gap) >= MEANINGFUL_GAP,
    };
  });
  return {
    differing: rows
      .filter((r) => r.differs)
      .sort((x, y) => Math.abs(y.gap) - Math.abs(x.gap)),
    similar: rows.filter((r) => !r.differs),
  };
}

/** Two areas picked on the Explore page, side by side against the same criteria. */
async function AreaCompare({
  params,
  profile,
  zips,
}: {
  params: Record<string, string | string[] | undefined>;
  profile: Profile;
  zips: [string, string];
}) {
  const criteria = parseCriteria(params, profile);
  const back = `/explore?${criteriaQuery(criteria)}`;
  const { office, problem } = await resolveOffice(
    criteria.city,
    criteria.office,
    profile,
  );
  const graded: AreaSuggestion[] = problem
    ? []
    : await gradeAreas(
        {
          city: criteria.city,
          office,
          modes: criteria.modes,
          maxMinutes: criteria.maxMinutes,
          rentMax: criteria.rentMax,
          bedrooms: criteria.bedrooms,
          stayMonths: criteria.stayMonths,
          priorities: profile.priorities,
          strict: false,
        },
        zips,
      );
  if (graded.length < 2) {
    return (
      <div className={ui.split}>
        <div className={ui.contentWide}>
          <Header current="compare" />
          <main className={styles.chooser}>
            <h1 className={styles.heading}>
              Those two areas couldn&apos;t be compared
            </h1>
            <p className={ui.muted}>
              {problem ??
                "One of them has no rent figure, or the two are the same area."}
            </p>
            <Link
              href={back}
              className={ui.button}
              style={{ alignSelf: "flex-start" }}
            >
              Back to Explore
            </Link>
          </main>
        </div>
        <div className={ui.panelNarrow} />
      </div>
    );
  }

  const [areaA, areaB] = graded;
  // Two ZIP codes can share a neighbourhood name, so add the ZIP code to tell them apart.
  const sameName = areaA.name === areaB.name;
  const label = (area: AreaSuggestion) =>
    sameName ? `${area.name} ${area.zip}` : area.name;
  const ids = areaA.topics
    .filter((t) => t.status !== "needs-input")
    .map((t) => t.id);
  const { differing, similar } = compareRows(areaA.topics, areaB.topics, ids);
  const outlines = await areaOutlines([areaA.zip, areaB.zip]);
  const pins: MapPin[] = [
    {
      kind: "letter",
      text: "A",
      lat: areaA.lat,
      lng: areaA.lng,
      title: label(areaA),
    },
    {
      kind: "letter",
      text: "B",
      lat: areaB.lat,
      lng: areaB.lng,
      title: label(areaB),
    },
  ];
  if (office)
    pins.push({
      kind: "office",
      lat: office.lat,
      lng: office.lng,
      title: "Your office",
    });

  const head = (
    letter: string,
    area: AreaSuggestion,
    other: AreaSuggestion,
  ) => (
    <th scope="col" className={styles.addressHead}>
      <div>
        <span className={styles.addressName}>
          <span className={styles.letter}>{letter}</span>
          {area.name}
        </span>
        <span className={ui.small}>
          ZIP code {area.zip}, {CITIES[criteria.city].name}
        </span>
        {area.score === null ? (
          <span className={styles.scoreTrailing}>–</span>
        ) : (
          <>
            <span
              aria-hidden="true"
              className={`${area.score >= (other.score ?? 0) ? styles.score : styles.scoreTrailing} count`}
              style={
                { "--target": area.score, "--i": 2 } as React.CSSProperties
              }
            />
            <span className="sr-only">{area.score} out of 100</span>
          </>
        )}
      </div>
    </th>
  );
  const body = (rows: typeof differing, quiet: boolean) =>
    rows.map((row) => (
      <tr key={row.id}>
        <th scope="row" className={styles.rowLabel}>
          {TOPIC_TITLES[row.id]}
        </th>
        <Cell
          topic={row.topicA}
          better={row.differs && row.gap > 0}
          dim={quiet || (row.differs && row.gap < 0)}
        />
        <Cell
          topic={row.topicB}
          better={row.differs && row.gap < 0}
          dim={quiet || (row.differs && row.gap > 0)}
        />
      </tr>
    ));

  return (
    <div className={ui.split}>
      <div className={ui.contentWide}>
        <Header current="compare" />
        <h1 className={`${styles.heading} reveal`}>
          {headline(
            { name: label(areaA), score: areaA.score },
            { name: label(areaB), score: areaB.score },
            differing,
          )}
        </h1>

        <div
          className={`${styles.scroll} reveal`}
          style={{ "--i": 2 } as React.CSSProperties}
        >
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col" className={styles.groupLabel}>
                  {differing.length > 0 ? "Where they differ" : "Topic"}
                </th>
                {head("A", areaA, areaB)}
                {head("B", areaB, areaA)}
              </tr>
            </thead>
            <tbody>
              {body(differing.length > 0 ? differing : similar, false)}
            </tbody>
          </table>
        </div>

        {differing.length > 0 && similar.length > 0 && (
          <div
            className={`${styles.scroll} reveal`}
            style={{ "--i": 4 } as React.CSSProperties}
          >
            <table className={styles.tableQuiet}>
              <thead>
                <tr>
                  <th scope="col" className={styles.groupLabel}>
                    About the same
                  </th>
                  <th scope="col" className={styles.empty}>
                    <br />
                  </th>
                  <th scope="col" className={styles.empty}>
                    <br />
                  </th>
                </tr>
              </thead>
              <tbody>{body(similar, true)}</tbody>
            </table>
          </div>
        )}

        <p className={ui.small}>
          Graded around the middle of each ZIP code, with commutes estimated
          from distance. <Link href={back}>Back to Explore</Link>
        </p>
      </div>

      <div className={ui.panelNarrow}>
        <MapPanel
          center={areaA}
          pins={pins}
          fitPins
          areas={outlines}
          lines={
            office
              ? [
                  { from: areaA, to: office },
                  { from: areaB, to: office, dashed: true },
                ]
              : []
          }
        />
        {office && (
          <div className={`${ui.card} ${styles.legend}`}>
            <span>
              <i className={styles.keySolid} /> A to your office
            </span>
            <span>
              <i className={styles.keyDashed} /> B to your office
            </span>
            <span>
              <i className={styles.keyOffice} /> Your office
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function AddressHead({
  letter,
  report,
  leads,
}: {
  letter: string;
  report: Report;
  leads: boolean;
}) {
  const { geo, unit } = report;
  const place = [geo.neighborhood, CITIES[geo.city].name]
    .filter(Boolean)
    .join(", ");
  return (
    <th scope="col" className={styles.addressHead}>
      <div>
        <span className={styles.addressName}>
          <span className={styles.letter}>{letter}</span>
          <Link href={reportHref(geo.city, geo.input, unit)}>{geo.label}</Link>
        </span>
        <span className={ui.small}>{place}</span>
        {report.overall === null ? (
          <span className={styles.scoreTrailing}>–</span>
        ) : (
          <>
            <span
              aria-hidden="true"
              className={`${leads ? styles.score : styles.scoreTrailing} count`}
              style={
                { "--target": report.overall, "--i": 2 } as React.CSSProperties
              }
            />
            <span className="sr-only">{report.overall} out of 100</span>
          </>
        )}
      </div>
    </th>
  );
}

function Cell({
  topic,
  better = false,
  dim = false,
}: {
  topic: Topic;
  better?: boolean;
  dim?: boolean;
}) {
  const graded = topic.status === "ok";
  const text = graded
    ? topic.summary
    : topic.status === "needs-input"
      ? topic.id === "commute"
        ? "Needs your office"
        : "Needs floor and direction"
      : topic.status === "error"
        ? "Couldn't load"
        : "No data for this city";
  return (
    <td className={styles.cell}>
      <div>
        <Grade grade={topic.grade} />
        <span
          className={
            better ? styles.better : dim || !graded ? ui.muted : undefined
          }
        >
          {text}
        </span>
        {better && <Check />}
      </div>
    </td>
  );
}

function Chooser({
  a,
  b,
  saved,
  problem,
}: {
  a: { city: CityId; address: string };
  b: { city: CityId; address: string };
  saved: SavedAddress[];
  problem?: string;
}) {
  return (
    <div className={ui.single}>
      <Header current="compare" />
      <main className={ui.columnCentered}>
        <h1 className={`${ui.display} reveal`}>
          Compare two addresses side by side
        </h1>
        {problem && (
          <p className={ui.error} role="alert">
            {problem}
          </p>
        )}
        <NavForm
          action="/compare"
          className={styles.chooserForm}
          submit="Compare"
          pending="Comparing…"
          buttonClassName={ui.button}
          buttonStyle={{ alignSelf: "flex-start" }}
        >
          <AddressField
            key={`a|${a.city}|${a.address}`}
            letter="A"
            cityName="ac"
            addressName="a"
            value={a}
          />
          <AddressField
            key={`b|${b.city}|${b.address}`}
            letter="B"
            cityName="bc"
            addressName="b"
            value={b}
          />
        </NavForm>
        {saved.length > 0 && (
          <div className={styles.savedPicks}>
            <span className={ui.small}>Or start from a saved address:</span>
            {saved.slice(0, 6).map((entry) => (
              <Link
                key={entry.id}
                className={ui.buttonSmall}
                href={
                  a.address
                    ? compareHref(a, entry)
                    : compareHref(entry, b.address ? b : undefined)
                }
              >
                {entry.label}
              </Link>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function AddressField({
  letter,
  cityName,
  addressName,
  value,
}: {
  letter: string;
  cityName: string;
  addressName: string;
  value: { city: CityId; address: string };
}) {
  return (
    <div className={styles.chooserRow}>
      <span className={styles.letter} aria-hidden="true">
        {letter}
      </span>
      <div className={ui.search}>
        <CitySelect name={cityName} value={value.city} />
        <span aria-hidden="true" className={ui.divider} />
        <AddressInput
          className={ui.searchInput}
          name={addressName}
          defaultValue={value.address}
          ariaLabel={`Address ${letter}`}
          cityField={cityName}
          anchor="bar"
          required
        />
      </div>
    </div>
  );
}
