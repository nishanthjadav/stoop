"use client";

// What a page shows while its data loads. Pages that end up with a map get the split
// layout straight away, and pages that end up as a single column get that, so the layout
// does not jump when the content arrives. Which one applies depends on the URL.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { DEFAULT_CITY } from "@/lib/constants";
import { parseCity } from "@/lib/params";
import { SearchBar } from "./bits";
import ui from "./ui.module.css";

function Wordmark() {
  return (
    <div className={ui.header}>
      <Link href="/" className={ui.wordmark}>
        Stoop
      </Link>
    </div>
  );
}

function Single() {
  return (
    <div className={ui.single} aria-busy="true">
      <Wordmark />
      <div className={ui.columnCentered}>
        <div className={ui.skeleton} style={{ height: 96, width: "85%" }} />
        <div className={ui.skeleton} style={{ height: 120 }} />
      </div>
    </div>
  );
}

function Split({ note, wide }: { note: string; wide: boolean }) {
  return (
    <div className={ui.split}>
      <div className={wide ? ui.contentWide : ui.content} aria-busy="true">
        <Wordmark />
        <p className={ui.small}>{note}</p>
        <div className={ui.skeleton} style={{ height: 80, width: "85%" }} />
        <div className={ui.skeleton} style={{ height: 380 }} />
      </div>
      <div className={wide ? ui.panelNarrow : ui.panel} />
    </div>
  );
}

function ByUrl({ splitWhen, note, wide }: { splitWhen: string[][]; note: string; wide: boolean }) {
  const params = useSearchParams();
  const split = splitWhen.some((group) => group.every((name) => params.get(name)));
  return split ? <Split note={note} wide={wide} /> : <Single />;
}

export default function PagePending({
  splitWhen,
  note,
  wide = false,
}: {
  /** Groups of query parameters. The page has a map when every parameter in any one group is set. */
  splitWhen: string[][];
  /** A line saying what is being fetched, shown above the placeholder of a split page. */
  note: string;
  wide?: boolean;
}) {
  return (
    // The URL is only known in the browser, so the server sends the single-column placeholder.
    <Suspense fallback={<Single />}>
      <ByUrl splitWhen={splitWhen} note={note} wide={wide} />
    </Suspense>
  );
}

function SearchFromUrl() {
  const params = useSearchParams();
  return <SearchBar city={parseCity(params.get("city") ?? undefined)} address={params.get("address") ?? ""} />;
}

/**
 * The placeholder for a report. It already shows the search bar with the address being
 * looked up, in the place the report will have it, so the bar on the page before can
 * glide there and stay put while the rest loads.
 */
export function ReportPending() {
  return (
    <div className={ui.split}>
      <div className={ui.content} aria-busy="true">
        <div className={ui.headerStack}>
          <Wordmark />
          <Suspense fallback={<SearchBar city={DEFAULT_CITY} />}>
            <SearchFromUrl />
          </Suspense>
        </div>
        <p className={ui.small}>Looking up the address and asking the city for its records…</p>
        <div className={ui.skeleton} style={{ height: 36, width: "60%" }} />
        <div className={ui.skeleton} style={{ height: 88, width: "45%" }} />
        <div className={ui.skeleton} style={{ height: 44 }} />
        <div className={ui.skeleton} style={{ height: 320 }} />
      </div>
      <div className={ui.panel} />
    </div>
  );
}

function Keyed({ on, fallback, children }: { on: string[]; fallback: React.ReactNode; children: React.ReactNode }) {
  const params = useSearchParams();
  const key = on.map((name) => params.getAll(name).join(",")).join("|");
  return (
    <Suspense key={key} fallback={fallback}>
      {children}
    </Suspense>
  );
}

/**
 * A loading boundary that starts over whenever one of the named query parameters changes.
 * A new search then goes straight to the placeholder for its results, laid out the way the
 * results will be, instead of leaving the previous page on screen until they are ready.
 */
export function FreshSuspense({
  on,
  fallback,
  children,
}: {
  /** The query parameters that make it a different search. */
  on: string[];
  fallback: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // The URL is only known in the browser; the outer boundary covers the server's first render.
    <Suspense fallback={fallback}>
      <Keyed on={on} fallback={fallback}>
        {children}
      </Keyed>
    </Suspense>
  );
}
