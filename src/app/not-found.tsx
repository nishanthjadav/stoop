import Link from "next/link";
import ui from "@/components/ui.module.css";
import styles from "./home.module.css";

export const metadata = { title: "Page not found · Stoop" };

export default function NotFound() {
  return (
    <div className={ui.single}>
      <div className={ui.header}>
        <Link href="/" className={ui.wordmark}>
          Stoop
        </Link>
      </div>
      <main className={styles.main}>
        <h1 className={`${styles.heading} reveal`}>That page doesn&apos;t exist, but any address does.</h1>
        <p className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
          <Link href="/" className={ui.button}>
            Look up an address
          </Link>
        </p>
      </main>
    </div>
  );
}
