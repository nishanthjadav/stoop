// The top bar. Kept apart from bits.tsx because it reads the session on the server.

import Link from "next/link";
import { Suspense } from "react";
import { currentUser } from "@/lib/auth";
import styles from "./ui.module.css";

function PersonIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c1-3.6 3.7-5.5 7-5.5s6 1.9 7 5.5" />
    </svg>
  );
}

/** The circle in the top-right corner: your initial when signed in, a person outline when not. */
async function Account({ current }: { current: boolean }) {
  const user = await currentUser();
  const className = current ? styles.accountCurrent : styles.account;
  if (user) {
    return (
      <Link href="/profile" className={className} aria-label="Your profile" title="Your profile">
        {user.email[0].toUpperCase()}
      </Link>
    );
  }
  return (
    <Link href="/sign-in" className={className} aria-label="Sign in" title="Sign in">
      <PersonIcon />
    </Link>
  );
}

export function Header({
  children,
  current,
}: {
  children?: React.ReactNode;
  current?: "explore" | "compare" | "profile" | "sign-in";
}) {
  return (
    <header className={styles.headerStack}>
      <div className={styles.header}>
        <Link href="/" className={styles.wordmark}>
          Stoop
        </Link>
        <nav className={styles.nav}>
          <Link href="/explore" className={current === "explore" ? styles.navLinkCurrent : styles.navLink}>
            Explore
          </Link>
          <Link href="/compare" className={current === "compare" ? styles.navLinkCurrent : styles.navLink}>
            Compare
          </Link>
          {/* Who is signed in is only known at request time, so this part streams in. */}
          <Suspense fallback={<span className={styles.account} aria-hidden="true" />}>
            <Account current={current === "profile" || current === "sign-in"} />
          </Suspense>
        </nav>
      </div>
      {/* Anything passed in (the address search on a report) gets a full row to itself. */}
      {children}
    </header>
  );
}
