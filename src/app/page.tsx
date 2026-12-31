import { Header } from "@/components/Header";
import { SearchBar } from "@/components/bits";
import ui from "@/components/ui.module.css";
import { DEFAULT_CITY } from "@/lib/constants";

export default function Home() {
  return (
    <div className={ui.single}>
      <Header />
      <main className={ui.columnCentered}>
        <h1 className={`${ui.display} reveal`}>Grade any address on commute, rent, safety, and neighborhood.</h1>
        <div className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
          <SearchBar city={DEFAULT_CITY} large />
        </div>
      </main>
    </div>
  );
}
