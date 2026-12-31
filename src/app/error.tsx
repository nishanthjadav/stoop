"use client";

// Shown when a page fails in a way nothing else caught. Individual data sources failing
// do not land here: a report shows the rest and marks the missing topic.

import Link from "next/link";
import ui from "@/components/ui.module.css";
import styles from "./home.module.css";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className={ui.single}>
      <div className={ui.header}>
        <Link href="/" className={ui.wordmark}>
          Stoop
        </Link>
      </div>
      <main className={styles.main}>
        <h1 className={styles.heading}>Something went wrong loading this page.</h1>
        <p className={ui.muted}>It is usually a public data service timing out. Trying again often works.</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className={ui.button} onClick={() => reset()}>
            Try again
          </button>
          <Link href="/" className={ui.buttonSmall} style={{ height: 48 }}>
            Back to search
          </Link>
        </div>
      </main>
    </div>
  );
}
