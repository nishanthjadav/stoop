import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Header } from "@/components/Header";
import { SearchBar } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { currentUser } from "@/lib/auth";
import { CITIES } from "@/lib/cities/meta";
import { DEFAULT_PROFILE } from "@/lib/constants";
import { first, parseCity, parseUnit } from "@/lib/params";
import { getProfile, isSaved } from "@/lib/profile";
import { buildReport } from "@/lib/report";
import { browserKey } from "@/lib/sources/google";
import { rentDataUpdated } from "@/lib/sources/rent";
import type { TopicId } from "@/lib/types";
import ReportView from "./ReportView";
import styles from "./report.module.css";

export async function generateMetadata({ searchParams }: Pick<PageProps<"/report">, "searchParams">) {
  const address = first((await searchParams).address);
  return { title: address ? `${address} · Stoop` : "Address report · Stoop" };
}

export default function ReportPage(props: PageProps<"/report">) {
  return (
    // The address comes from the URL and the profile from the session, so the whole
    // report is worked out at request time and streams in behind this placeholder.
    <Suspense fallback={<Loading />}>
      <ReportLoader searchParams={props.searchParams} />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className={ui.split}>
      <div className={ui.content} aria-busy="true">
        <div className={ui.header}>
          <Link href="/" className={ui.wordmark}>
            Stoop
          </Link>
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

async function ReportLoader({ searchParams }: Pick<PageProps<"/report">, "searchParams">) {
  const params = await searchParams;
  const city = parseCity(params.city);
  const address = first(params.address);
  if (!address) redirect("/");
  const unit = parseUnit(params);

  const user = await currentUser();
  const profile = user ? await getProfile(user.id) : DEFAULT_PROFILE;
  const result = await buildReport(city, address, unit, profile);
  const header = (
    <Header>
      <SearchBar city={city} address={address} />
    </Header>
  );

  if (!result.ok) {
    return (
      <div className={ui.split}>
        <div className={ui.content}>
          {header}
          <div className={styles.problem}>
            <h1 className={styles.problemTitle}>We couldn&apos;t find that address.</h1>
            <p className={ui.muted}>{result.message}</p>
            <p className={ui.small}>
              Stoop covers{" "}
              {Object.values(CITIES)
                .map((c) => c.name)
                .join(", ")}
              . Leave out the apartment number if the lookup is failing.
            </p>
          </div>
        </div>
        <div className={ui.panel} />
      </div>
    );
  }

  const { report } = result;
  const saved = user ? await isSaved(user.id, city, report.geo.input) : false;
  const tab = first(params.tab);
  return (
    <ReportView
      // A new address or new unit details is a new report: start it fresh (closed form, replayed entrance).
      key={`${city}|${report.geo.input}|${unit.floor}|${unit.facing}|${unit.askingRent}`}
      initialTab={report.topics.some((t) => t.id === tab) ? (tab as TopicId) : "overview"}
      header={header}
      report={report}
      cityName={CITIES[city].name}
      signedIn={Boolean(user)}
      saved={saved}
      office={
        profile.officeLat !== null && profile.officeLng !== null
          ? { lat: profile.officeLat, lng: profile.officeLng }
          : null
      }
      googleKey={browserKey()}
      rentUpdated={rentDataUpdated}
    />
  );
}
