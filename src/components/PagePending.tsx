"use client";

// What a page shows while its data loads. Pages that end up with a map get the split
// layout straight away, and pages that end up as a single column get that, so the layout
// does not jump when the content arrives. Which one applies depends on the URL.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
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
