"use client";

import { startTransition, useActionState, useState } from "react";
import { requestSignInLink, type SignInState } from "@/app/actions";
import ui from "@/components/ui.module.css";
import styles from "./sign-in.module.css";

const INITIAL: SignInState = { status: "idle" };

export default function SignInForm({ google }: { google: React.ReactNode }) {
  const [state, action, pending] = useActionState(requestSignInLink, INITIAL);
  // Shown in place of the browser's own "Please fill out this field" bubble.
  const [problem, setProblem] = useState<string | null>(null);

  if (state.status === "sent") {
    return (
      <div className={ui.notice} role="status">
        <p>
          <strong>Check your email.</strong> We sent a sign-in link to {state.email}. It works once and expires in
          15 minutes.
        </p>
      </div>
    );
  }
  if (state.status === "dev") {
    return (
      <div className={ui.notice} role="status">
        <p>
          <strong>Email isn&apos;t set up on this machine</strong>, so here is the link that would have been sent to{" "}
          {state.email}. It is also printed in the terminal.
        </p>
        <p style={{ marginTop: 12 }}>
          <a href={state.link} className={ui.button}>
            Finish signing in
          </a>
        </p>
      </div>
    );
  }

  return (
    // Submitted by hand rather than through `action=`, because React clears a form after an
    // action runs, which would wipe the email someone needs to correct.
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <label className={ui.field}>
        Email
        <span className={styles.emailWrap}>
          <input
            className={styles.email}
            type="email"
            name="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
            aria-invalid={problem ? true : undefined}
            onChange={() => setProblem(null)}
            onInvalid={(event) => {
              // Cancelling this keeps the browser's bubble away; the form still does not submit.
              event.preventDefault();
              setProblem(
                event.currentTarget.validity.valueMissing
                  ? "Enter your email address"
                  : "Enter a full email address, like you@example.com",
              );
              event.currentTarget.focus();
            }}
          />
          {problem && (
            <span role="alert" className={`${styles.message} fade`}>
              {problem}
            </span>
          )}
        </span>
      </label>
      <button type="submit" className={ui.button} disabled={pending} style={{ height: 52 }}>
        {pending ? "Creating your link…" : "Email me a sign-in link"}
      </button>
      {state.status === "error" && (
        <p className={ui.error} role="alert">
          {state.message}
        </p>
      )}
      {google}
    </form>
  );
}
