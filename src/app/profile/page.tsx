import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { removeSavedAction, signOutAction } from "@/app/actions";
import { Header } from "@/components/Header";
import ui from "@/components/ui.module.css";
import { currentUser } from "@/lib/auth";
import { CITIES } from "@/lib/cities/meta";
import { compareHref, reportHref } from "@/lib/params";
import { getProfile, listSaved } from "@/lib/profile";
import ProfileForm from "./ProfileForm";
import styles from "./profile.module.css";

export const metadata = { title: "Profile · Stoop" };

export default function ProfilePage() {
  return (
    // Everything here belongs to the signed-in user, so it streams in at request time.
    <Suspense fallback={<Loading />}>
      <ProfileLoader />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className={ui.single} aria-busy="true">
      <div className={ui.header}>
        <Link href="/" className={ui.wordmark}>
          Stoop
        </Link>
      </div>
      <div className={ui.column}>
        <div className={ui.skeleton} style={{ height: 80, width: "80%" }} />
        <div className={ui.skeleton} style={{ height: 420 }} />
      </div>
    </div>
  );
}

async function ProfileLoader() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  const [profile, saved] = await Promise.all([
    getProfile(user.id),
    listSaved(user.id),
  ]);

  return (
    <div className={ui.single}>
      <Header current="profile" />
      <main className={ui.column}>
        <h1 className={`${styles.heading} reveal`}>
          Your office, budget, and priorities shape every score.
        </h1>

        <div className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
          {/* Keyed on the saved values so the form is rebuilt, not left showing stale choices, when they change. */}
          <ProfileForm key={JSON.stringify(profile)} profile={profile} />
        </div>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Saved addresses</h2>
          <div className={styles.sectionBody}>
            {saved.length === 0 ? (
              <p className={ui.muted}>
                Nothing saved yet. Open a report and choose “Save address”.
              </p>
            ) : (
              <ul className={styles.savedList}>
                {saved.map((entry) => (
                  <li key={entry.id} className={styles.savedRow}>
                    <Link
                      href={reportHref(entry.city, entry.address, {
                        floor: entry.floor,
                        facing: entry.facing,
                        askingRent: entry.askingRent,
                      })}
                      className={styles.savedLink}
                    >
                      <span>
                        <span className={styles.savedName}>{entry.label}</span>
                        <span className={ui.small}>
                          {" "}
                          · {CITIES[entry.city].name}
                        </span>
                      </span>
                      <span className={styles.savedScore}>
                        {entry.score ?? "–"}
                      </span>
                    </Link>
                    <form action={removeSavedAction}>
                      <input type="hidden" name="id" value={entry.id} />
                      <button
                        type="submit"
                        className={styles.remove}
                        aria-label={`Remove ${entry.label}`}
                      >
                        Remove
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            {saved.length >= 2 && (
              <Link
                href={compareHref(saved[0], saved[1])}
                className={styles.link}
              >
                Compare the two most recent
              </Link>
            )}
          </div>
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Account</h2>
          <div className={styles.sectionBody}>
            <p>{user.email}</p>
            <form action={signOutAction}>
              <button type="submit" className={ui.buttonSmall}>
                Sign out
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
