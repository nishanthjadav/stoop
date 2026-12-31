import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Header } from "@/components/Header";
import ui from "@/components/ui.module.css";
import { currentUser } from "@/lib/auth";
import { first } from "@/lib/params";
import SignInForm from "./SignInForm";
import styles from "./sign-in.module.css";

export const metadata = { title: "Sign in · Stoop" };

async function LinkProblem({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  // Someone already signed in has no use for this page.
  if (await currentUser()) redirect("/profile");
  const problem = first((await searchParams).problem);
  if (problem !== "expired") return null;
  return (
    <p className={ui.error} role="alert">
      That sign-in link has expired or was already used. Enter your email to get a new one.
    </p>
  );
}

export default function SignInPage(props: PageProps<"/sign-in">) {
  return (
    <div className={ui.single}>
      <Header current="sign-in" />
      <main className={styles.main}>
        <h1 className={`${styles.heading} reveal`}>Sign in to save addresses and set your commute.</h1>
        <Suspense fallback={null}>
          <LinkProblem searchParams={props.searchParams} />
        </Suspense>
        <div className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
          <SignInForm />
        </div>
      </main>
    </div>
  );
}
