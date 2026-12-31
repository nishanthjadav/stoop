import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Header } from "@/components/Header";
import ui from "@/components/ui.module.css";
import { currentUser } from "@/lib/auth";
import { googleConfigured } from "@/lib/google-auth";
import { first } from "@/lib/params";
import SignInForm from "./SignInForm";
import styles from "./sign-in.module.css";

export const metadata = { title: "Sign in · Stoop" };

const PROBLEMS: Record<string, string> = {
  expired: "That sign-in link has expired or was already used. Enter your email to get a new one.",
  google: "Google sign-in didn't finish. Try again, or get a link by email instead.",
  "google-setup":
    "Google sign-in isn't set up on this machine yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.local; the README has the steps.",
};

async function LinkProblem({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  // Someone already signed in has no use for this page.
  if (await currentUser()) redirect("/profile");
  const message = PROBLEMS[first((await searchParams).problem)];
  if (!message) return null;
  return (
    <p className={ui.error} role="alert">
      {message}
    </p>
  );
}

export default function SignInPage(props: PageProps<"/sign-in">) {
  return (
    <div className={ui.single}>
      <Header current="sign-in" />
      <main className={styles.main}>
        <h1 className={`${ui.display} reveal`}>Sign in to save addresses and set your commute.</h1>
        <Suspense fallback={null}>
          <LinkProblem searchParams={props.searchParams} />
        </Suspense>
        <div className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
          {/* In development the button always shows, and says what is missing if Google is not set up. */}
          <SignInForm google={googleConfigured() || process.env.NODE_ENV !== "production"} />
        </div>
      </main>
    </div>
  );
}
