"use client";

// The report screen: score and verdict, a tab per topic, and the right-hand panel that
// switches between the map, the street photo and the window view.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toggleSavedAction } from "@/app/actions";
import MapPanel, { type MapPin } from "@/components/MapPanel";
import { Chevron, Grade } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { FACINGS } from "@/lib/constants";
import { loadGoogleMaps } from "@/lib/google-maps-loader";
import { compareHref } from "@/lib/params";
import { FACING_DEGREES, FACING_LABEL } from "@/lib/sun";
import type { Report, RentSeries, Topic, TopicId } from "@/lib/types";
import styles from "./report.module.css";

type Tab = "overview" | TopicId;
type Mode = "map" | "street" | "window";

const TAB_LABELS: Record<TopicId, string> = {
  commute: "Commute",
  rent: "Price",
  safety: "Safety",
  neighborhood: "Area",
  light: "View",
  noise: "Noise",
  building: "Building",
  coming: "Coming",
};

// The six topics shown as headline figures on the overview; the rest are listed under them.
const HEADLINE_TOPICS: TopicId[] = ["commute", "rent", "safety", "neighborhood", "light", "noise"];

const WALK_RADIUS_M = 400;

interface Props {
  header: React.ReactNode;
  report: Report;
  cityName: string;
  signedIn: boolean;
  saved: boolean;
  office: { lat: number; lng: number } | null;
  googleKey: string | null;
  rentUpdated: string;
  /** The tab to open on, from the URL. */
  initialTab: "overview" | TopicId;
}

export default function ReportView({
  header,
  report,
  cityName,
  signedIn,
  saved,
  office,
  googleKey,
  rentUpdated,
  initialTab,
}: Props) {
  const [tab, setTabState] = useState<Tab>(initialTab);
  // The open tab lives in the URL too, so a shared link, a reload or an update to the unit
  // details comes back to the same tab. replaceState avoids a trip to the server.
  const setTab = (next: Tab) => {
    setTabState(next);
    setSettled(true);
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };
  const [mode, setModeState] = useState<Mode>("map");
  // The entrance animations (staggered tiles, the map gliding in) play once, when the report
  // first appears. After the first tab or panel switch, content just fades in quickly.
  const [settled, setSettled] = useState(false);
  const setMode = (next: Mode) => {
    setModeState(next);
    setSettled(true);
  };
  const [editingUnit, setEditingUnit] = useState(false);
  const { geo, unit, topics } = report;
  const topic = (id: TopicId) => topics.find((t) => t.id === id)!;

  const place = [geo.neighborhood, cityName, geo.zip].filter(Boolean).join(", ");
  const unitText = [
    unit.floor ? `Floor ${unit.floor}` : null,
    unit.facing ? `facing ${FACING_LABEL[unit.facing]}` : null,
    unit.askingRent ? `asking $${unit.askingRent.toLocaleString("en-US")}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  const pins: MapPin[] = [{ kind: "address", lat: geo.lat, lng: geo.lng, title: geo.label }];
  if (office) pins.push({ kind: "office", lat: office.lat, lng: office.lng, title: "Your office" });
  // The map opens on the wider neighbourhood and glides in to the address.
  const flyFrom = { lat: geo.lat, lng: geo.lng, zoom: 12.5 };

  return (
    <div className={ui.split}>
      <div className={ui.content}>
        {header}

        <div className={`${styles.titleBlock} reveal`}>
          <h1 className={styles.address}>{geo.label}</h1>
          <p className={ui.small}>
            {place}
            {unitText ? ` · ${unitText}` : ""}
            {" · "}
            <button type="button" className={styles.textButton} onClick={() => setEditingUnit((open) => !open)}>
              {unitText ? "Edit unit details" : "Add floor, window direction, and asking rent"}
            </button>
          </p>
          {editingUnit && <UnitForm report={report} tab={tab} />}
        </div>

        <div className={`${styles.scoreRow} reveal`} style={{ "--i": 1 } as React.CSSProperties}>
          <div className={styles.score}>
            {report.overall === null ? (
              <span className={styles.scoreNumber}>–</span>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className={`${styles.scoreNumber} count`}
                  style={{ "--target": report.overall, "--i": 1 } as React.CSSProperties}
                />
                <span className="sr-only">{report.overall}</span>
              </>
            )}
            <span className={styles.scoreOutOf}>/100</span>
          </div>
          <p className={styles.verdict}>{report.verdict}</p>
        </div>

        <div className={`${styles.actions} reveal`} style={{ "--i": 2 } as React.CSSProperties}>
          {signedIn ? (
            <form action={toggleSavedAction}>
              <input type="hidden" name="city" value={geo.city} />
              <input type="hidden" name="address" value={geo.input} />
              <input type="hidden" name="label" value={geo.label} />
              <input type="hidden" name="lat" value={geo.lat} />
              <input type="hidden" name="lng" value={geo.lng} />
              <input type="hidden" name="floor" value={unit.floor ?? ""} />
              <input type="hidden" name="facing" value={unit.facing ?? ""} />
              <input type="hidden" name="rent" value={unit.askingRent ?? ""} />
              <input type="hidden" name="score" value={report.overall ?? ""} />
              <button type="submit" className={ui.buttonSmall} aria-pressed={saved}>
                {saved ? "Saved" : "Save address"}
              </button>
            </form>
          ) : (
            <Link href="/sign-in" className={ui.buttonSmall}>
              Sign in to save
            </Link>
          )}
          <Link href={compareHref({ city: geo.city, address: geo.input })} className={ui.buttonSmall}>
            Compare with another
          </Link>
        </div>

        <div
          className={`${styles.tabs} reveal`}
          style={{ "--i": 3 } as React.CSSProperties}
          role="tablist"
          aria-label="Topics"
        >
          <TabButton current={tab} id="overview" onSelect={setTab}>
            Overview
          </TabButton>
          {topics.map((t) => (
            <TabButton key={t.id} current={tab} id={t.id} onSelect={setTab}>
              {TAB_LABELS[t.id]}
            </TabButton>
          ))}
        </div>

        {tab === "overview" ? (
          <Overview topics={topics} onOpen={setTab} signedIn={signedIn} stagger={!settled} />
        ) : (
          <TopicPanel
            key={tab}
            topic={topic(tab)}
            signedIn={signedIn}
            onEditUnit={() => setEditingUnit(true)}
            rentSeries={tab === "rent" ? report.rentSeries : null}
            cityName={cityName}
            rentUpdated={rentUpdated}
          />
        )}
      </div>

      <div className={ui.panel}>
        {mode === "map" && (
          <>
            <MapPanel
              center={geo}
              zoom={15.3}
              flyFrom={settled ? undefined : flyFrom}
              pins={pins.filter((p) => p.kind === "address")}
              stations={report.map.stations}
              food={report.map.food}
              projects={report.map.projects}
              circle={{ lat: geo.lat, lng: geo.lng, radiusM: WALK_RADIUS_M }}
            />
            <Legend hasProjects={report.map.projects.length > 0} hasStations={report.map.stations.length > 0} />
          </>
        )}
        {mode === "street" && <StreetView key="street" lat={geo.lat} lng={geo.lng} googleKey={googleKey} />}
        {mode === "window" && (
          <WindowView report={report} googleKey={googleKey} onEditUnit={() => setEditingUnit(true)} />
        )}

        <div className={`${ui.card} ${styles.switch}`} role="group" aria-label="What this panel shows">
          {(["map", "street", "window"] as Mode[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              className={mode === option ? styles.switchOn : styles.switchOff}
              onClick={() => setMode(option)}
            >
              {option[0].toUpperCase() + option.slice(1)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function TabButton({
  id,
  current,
  onSelect,
  children,
}: {
  id: Tab;
  current: Tab;
  onSelect: (tab: Tab) => void;
  children: React.ReactNode;
}) {
  const selected = id === current;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={selected ? styles.tabOn : styles.tab}
      onClick={() => onSelect(id)}
    >
      {children}
    </button>
  );
}

function Overview({
  topics,
  onOpen,
  signedIn,
  stagger,
}: {
  topics: Topic[];
  onOpen: (tab: Tab) => void;
  signedIn: boolean;
  /** True on first appearance, when tiles arrive one after another. */
  stagger: boolean;
}) {
  const headline = HEADLINE_TOPICS.map((id) => topics.find((t) => t.id === id)!);
  const rest = topics.filter((t) => !HEADLINE_TOPICS.includes(t.id));
  return (
    <>
      <div className={styles.tiles}>
        {headline.map((t, index) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.tile} ${stagger ? "reveal" : "fade"}`}
            style={stagger ? ({ "--i": index + 4 } as React.CSSProperties) : undefined}
            onClick={() => onOpen(t.id)}
          >
            <span className={styles.tileTop}>
              <span className={styles.tileTitle}>{t.title}</span>
              <Grade grade={t.grade} />
            </span>
            {t.status === "ok" ? (
              <>
                <span className={styles.tileNumber}>{t.headline}</span>
                <span className={ui.small}>{t.detail}</span>
              </>
            ) : (
              <span className={styles.tilePrompt}>
                {t.id === "commute" && t.status === "needs-input" && !signedIn
                  ? "Sign in and add your office to grade the commute."
                  : t.detail}
              </span>
            )}
          </button>
        ))}
      </div>
      <div
        className={`${styles.rest} ${stagger ? "reveal" : "fade"}`}
        style={stagger ? ({ "--i": 10 } as React.CSSProperties) : undefined}
      >
        <span className={ui.muted}>Also graded:</span>
        {rest.map((t) => (
          <button key={t.id} type="button" className={styles.restItem} onClick={() => onOpen(t.id)}>
            <Grade grade={t.grade} />
            {t.title}
            {t.status === "ok" && t.summary ? <span className={ui.muted}>{t.summary}</span> : null}
          </button>
        ))}
      </div>
    </>
  );
}

function TopicPanel({
  topic,
  signedIn,
  onEditUnit,
  rentSeries,
  cityName,
  rentUpdated,
}: {
  topic: Topic;
  signedIn: boolean;
  onEditUnit: () => void;
  rentSeries: RentSeries | null;
  cityName: string;
  rentUpdated: string;
}) {
  return (
    <section className={`${styles.topic} fade`} role="tabpanel">
      <div className={styles.topicHead}>
        <div>
          <h2 className={styles.topicNumber}>{topic.status === "ok" ? topic.headline : topic.title}</h2>
          <p className={ui.muted}>{topic.detail}</p>
        </div>
        <Grade grade={topic.grade} />
      </div>

      {topic.status === "needs-input" && topic.id === "commute" && (
        <Link href={signedIn ? "/profile" : "/sign-in"} className={ui.buttonSmall} style={{ alignSelf: "flex-start" }}>
          {signedIn ? "Add your office address" : "Sign in to add your office"}
        </Link>
      )}
      {topic.status === "needs-input" && topic.id === "light" && (
        <button type="button" className={ui.buttonSmall} style={{ alignSelf: "flex-start" }} onClick={onEditUnit}>
          Add floor and window direction
        </button>
      )}

      {rentSeries && rentSeries.rent.length > 12 && <RentChart series={rentSeries} cityName={cityName} />}

      {topic.facts.length > 0 && (
        <dl className={styles.facts}>
          {topic.facts.map((fact) => (
            <div key={fact.label} className={styles.fact}>
              <dt>{fact.label}</dt>
              <dd>
                <span className={fact.bad ? styles.factBad : styles.factValue}>{fact.value}</span>
                {fact.note && <span className={ui.small}>{fact.note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {topic.sources.length > 0 && (
        <p className={ui.small}>
          Source:{" "}
          {topic.sources.map((source, index) => (
            <span key={source.name}>
              {index > 0 && ", "}
              {source.url ? (
                <a href={source.url} target="_blank" rel="noreferrer">
                  {source.name}
                </a>
              ) : (
                source.name
              )}
            </span>
          ))}
          {topic.id === "rent" ? `. Figures refreshed ${rentUpdated}.` : ". Fetched live, kept for up to a day."}
        </p>
      )}
    </section>
  );
}

/** Typical rent for the ZIP code against the whole city, each as a line over the last six years. */
function RentChart({ series, cityName }: { series: RentSeries; cityName: string }) {
  const width = 560;
  const height = 180;
  const pad = 6;
  const all = [...series.rent, ...series.cityRent].map(([, value]) => value);
  const min = Math.min(...all) * 0.97;
  const max = Math.max(...all) * 1.03;
  const months = series.rent.map(([month]) => month);
  const allMonths = series.cityRent.length > series.rent.length ? series.cityRent.map(([m]) => m) : months;
  const x = (month: string) => pad + (allMonths.indexOf(month) / Math.max(1, allMonths.length - 1)) * (width - pad * 2);
  const y = (value: number) => height - pad - ((value - min) / (max - min)) * (height - pad * 2);
  const path = (points: [string, number][]) =>
    points
      .filter(([month]) => allMonths.includes(month))
      .map(([month, value]) => `${x(month).toFixed(1)},${y(value).toFixed(1)}`)
      .join(" ");
  const last = series.rent[series.rent.length - 1];
  return (
    <figure className={styles.chart}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Typical rent in ZIP code ${series.zip} compared with ${cityName} since ${allMonths[0]}`}
      >
        {[0.25, 0.5, 0.75].map((fraction) => (
          <line key={fraction} x1="0" x2={width} y1={height * fraction} y2={height * fraction} stroke="#e4e6ea" />
        ))}
        {series.cityRent.length > 0 && (
          <polyline points={path(series.cityRent)} fill="none" stroke="#5c6066" strokeWidth="2" strokeDasharray="5 5" />
        )}
        <polyline points={path(series.rent)} fill="none" stroke="#17191c" strokeWidth="3" strokeLinejoin="round" />
        <circle cx={x(last[0])} cy={y(last[1])} r="5" fill="#17191c" />
      </svg>
      <div className={styles.chartAxis}>
        <span>{allMonths[0].slice(0, 4)}</span>
        <span>{allMonths[allMonths.length - 1].slice(0, 4)}</span>
      </div>
      <figcaption className={styles.chartLegend}>
        <span>
          <i className={styles.swatchSolid} /> ZIP code {series.zip}
        </span>
        {series.cityRent.length > 0 && (
          <span>
            <i className={styles.swatchDashed} /> {cityName} overall
          </span>
        )}
      </figcaption>
    </figure>
  );
}

function UnitForm({ report, tab }: { report: Report; tab: Tab }) {
  const { geo, unit } = report;
  return (
    <form action="/report" className={styles.unitForm}>
      <input type="hidden" name="city" value={geo.city} />
      <input type="hidden" name="address" value={geo.input} />
      {tab !== "overview" && <input type="hidden" name="tab" value={tab} />}
      <label className={ui.field} style={{ flex: "0 1 90px" }}>
        Floor
        <input className={ui.input} name="floor" inputMode="numeric" defaultValue={unit.floor ?? ""} />
      </label>
      <label className={ui.field} style={{ flex: "1 1 150px" }}>
        Windows face
        <span className={ui.selectWrap}>
          <select name="facing" defaultValue={unit.facing ?? ""}>
            <option value="">Not sure</option>
            {FACINGS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <Chevron size={16} />
        </span>
      </label>
      <label className={ui.field} style={{ flex: "1 1 130px" }}>
        Asking rent
        <input
          className={`${ui.input} ${ui.mono}`}
          name="rent"
          inputMode="numeric"
          placeholder="$"
          defaultValue={unit.askingRent ?? ""}
        />
      </label>
      <button type="submit" className={ui.buttonSmall}>
        Update
      </button>
    </form>
  );
}

function Legend({ hasProjects, hasStations }: { hasProjects: boolean; hasStations: boolean }) {
  return (
    <div className={`${ui.card} ${styles.legend}`}>
      <span>
        <i className={styles.keyAddress} /> This address
      </span>
      {hasStations && (
        <span>
          <i className={styles.keyStation} /> Rail or subway station
        </span>
      )}
      <span>
        <i className={styles.keyWalk} /> 5-minute walk
      </span>
      {hasProjects && (
        <span>
          <i className={styles.keyProject} /> New building filed
        </span>
      )}
      <span>
        <i className={styles.keyFood} /> Restaurant or cafe
      </span>
    </div>
  );
}

function PanelMessage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className={`${styles.panelMessage} fade`}>
      <h2>{title}</h2>
      <div className={ui.muted}>{children}</div>
    </div>
  );
}

/**
 * Google only serves street photos inside a page to a Maps key with billing switched on.
 * Without that (NEXT_PUBLIC_GOOGLE_STREET_VIEW=on says the key has it), the panel offers
 * Street View on Google Maps itself, which is free and needs no key.
 */
const EMBED_STREET_VIEW = process.env.NEXT_PUBLIC_GOOGLE_STREET_VIEW === "on";

function StreetView({ lat, lng, googleKey }: { lat: number; lng: number; googleKey: string | null }) {
  if (googleKey && EMBED_STREET_VIEW) return <StreetPhoto lat={lat} lng={lng} googleKey={googleKey} />;
  return (
    <PanelMessage title="Street photo">
      <p>See the building and the block from street level on Google Maps.</p>
      <a
        className={ui.buttonSmall}
        href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`}
        target="_blank"
        rel="noreferrer"
      >
        Open Street View
      </a>
    </PanelMessage>
  );
}

/** Compass bearing from one point to another, in degrees. */
function bearingTo(fromLat: number, fromLng: number, toLat: number, toLng: number): number {
  const dLng = ((toLng - fromLng) * Math.PI) / 180;
  const from = (fromLat * Math.PI) / 180;
  const to = (toLat * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(to);
  const x = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Google's street-level photo nearest the address, turned to face it. */
function StreetPhoto({ lat, lng, googleKey }: { lat: number; lng: number; googleKey: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadGoogleMaps(googleKey)
      .then((maps) => maps.importLibrary("streetView"))
      .then(async ({ StreetViewService, StreetViewPanorama }) => {
        const { data } = await new StreetViewService().getPanorama({
          location: { lat, lng },
          radius: 80,
          preference: "nearest",
          sources: ["outdoor"],
        });
        if (cancelled || !frame.current || !data.location) return;
        const from = data.location.latLng;
        new StreetViewPanorama(frame.current, {
          pano: data.location.pano,
          // The photo is taken from the street, so turn the camera toward the building.
          pov: { heading: bearingTo(from.lat(), from.lng(), lat, lng), pitch: 8 },
          zoom: 0,
          addressControl: false,
          fullscreenControl: false,
          motionTracking: false,
          showRoadLabels: false,
        });
      })
      .catch(() => {
        if (!cancelled) setProblem("Google has no street photo for this address, or the Maps key was refused.");
      });
    return () => {
      cancelled = true;
    };
  }, [lat, lng, googleKey]);

  if (problem) {
    return (
      <PanelMessage title="Street photo">
        <p>{problem}</p>
      </PanelMessage>
    );
  }
  return <div ref={frame} className={styles.frame} role="img" aria-label="Street view of the address" />;
}

/** A point `metres` away from an origin in the compass direction `bearing`. */
function offset(lat: number, lng: number, bearing: number, metres: number) {
  const rad = (bearing * Math.PI) / 180;
  const dLat = (metres * Math.cos(rad)) / 111_320;
  const dLng = (metres * Math.sin(rad)) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return { lat: lat + dLat, lng: lng + dLng };
}

function WindowView({
  report,
  googleKey,
  onEditUnit,
}: {
  report: Report;
  googleKey: string | null;
  onEditUnit: () => void;
}) {
  const { geo, unit } = report;
  const light = report.topics.find((t) => t.id === "light")!;
  if (!unit.floor || !unit.facing) {
    return (
      <PanelMessage title="View from the window">
        <p>Add the floor and the direction the windows face to see the view and the hours of direct sun.</p>
        <button type="button" className={ui.buttonSmall} onClick={onEditUnit}>
          Add floor and window direction
        </button>
      </PanelMessage>
    );
  }
  const sun =
    light.status === "ok" ? (
      <p>
        <strong className={styles.sunNumber}>{light.headline}</strong> {light.detail}.
      </p>
    ) : null;
  if (!googleKey) {
    return (
      <PanelMessage title="View from the window">
        {sun}
        <p>
          A 3D view from floor {unit.floor}, looking {FACING_LABEL[unit.facing]}, appears here once a Google Maps key is
          added to the settings file.
        </p>
      </PanelMessage>
    );
  }
  // Google's 3D map places the camera `range` metres behind the point it looks at, so aim
  // at a spot 80 m in front of the window to put the camera at the window itself.
  const bearing = FACING_DEGREES[unit.facing];
  const target = offset(geo.lat, geo.lng, bearing, 80);
  const altitude = Math.round(unit.floor * 3.2);
  return (
    <>
      <div className={styles.frame}>
        <gmp-map-3d
          mode="satellite"
          center={`${target.lat},${target.lng},${altitude}`}
          heading={String(bearing)}
          tilt="88"
          range="80"
          style={{ width: "100%", height: "100%", display: "block" }}
        />
      </div>
      <Window3DLoader googleKey={googleKey} />
      {sun && <div className={`${ui.card} ${styles.sunCard}`}>{sun}</div>}
    </>
  );
}

/** Loads Google's 3D map element once. It defines the <gmp-map-3d> tag used above. */
function Window3DLoader({ googleKey }: { googleKey: string }) {
  useEffect(() => {
    loadGoogleMaps(googleKey)
      .then((maps) => maps.importLibrary("maps3d"))
      .catch(() => {
        // The panel stays empty; the sunlight figure beside it does not depend on Google.
      });
  }, [googleKey]);
  return null;
}
