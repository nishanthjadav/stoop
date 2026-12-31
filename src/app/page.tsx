import { Header } from "@/components/Header";
import { SearchBar } from "@/components/bits";
import StreetScene from "@/components/StreetScene";
import ui from "@/components/ui.module.css";
import { DEFAULT_CITY } from "@/lib/constants";

export default function Home() {
  return (
    <div className={`${ui.single} ${ui.street}`}>
      <Header />
      <main className={ui.columnCentered}>
        <h1 className={`${ui.display} reveal`}>
          A report card for any address
        </h1>
        <div className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
          <SearchBar city={DEFAULT_CITY} large />
        </div>
      </main>
      <StreetScene />
    </div>
  );
}
