"use client";

// The home page. A browser component only so the map can glide to whichever city is
// picked in the search bar.

import { useState } from "react";
import MapPanel from "@/components/MapPanel";
import { SearchBar } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { CITIES } from "@/lib/cities/meta";
import { DEFAULT_CITY } from "@/lib/constants";
import type { CityId } from "@/lib/types";
import styles from "./home.module.css";

export default function HomeView({ header }: { header: React.ReactNode }) {
  const [city, setCity] = useState<CityId>(DEFAULT_CITY);
  return (
    <div className={ui.split}>
      <div className={ui.contentHome}>
        {header}
        <main className={styles.main}>
          <h1 className={`${styles.heading} reveal`}>Grade any address on commute, rent, safety and neighborhood.</h1>
          <div className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
            <SearchBar city={DEFAULT_CITY} large onCityChange={setCity} />
          </div>
        </main>
      </div>
      <div className={ui.panel}>
        <MapPanel center={CITIES[city].center} zoom={12.2} followCenter />
      </div>
    </div>
  );
}
