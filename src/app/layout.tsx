import type { Metadata } from "next";
import { DM_Mono, DM_Sans } from "next/font/google";
import { ViewTransition } from "react";
import "./globals.css";

const dmSans = DM_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-dm-sans" });
const dmMono = DM_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-dm-mono" });

export const metadata: Metadata = {
  title: "Stoop",
  description: "Grade any address on commute, rent, safety, and neighborhood.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${dmSans.variable} ${dmMono.variable}`}>
      <body>
        {/* Going to another page, or from a placeholder to the loaded page, cross-fades (see globals.css). */}
        <ViewTransition default="page">{children}</ViewTransition>
      </body>
    </html>
  );
}
