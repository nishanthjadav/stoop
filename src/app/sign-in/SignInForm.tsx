"use client";

import { startTransition, useActionState, useState } from "react";
import { requestSignInLink, type SignInState } from "@/app/actions";
import ui from "@/components/ui.module.css";
import styles from "./sign-in.module.css";

const INITIAL: SignInState = { status: "idle" };

/** Google's "G" mark, as its sign-in branding rules ask for. */
function GoogleMark() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.184l-2.908-2.258c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.707A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.707V4.961H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.039l3.007-2.332z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.961L3.964 7.293C4.672 5.166 6.656 3.58 9 3.58z"
      />
    </svg>
  );
}

export default function SignInForm({ google }: { google: boolean }) {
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
      {google && (
        <>
          <p className={styles.or}>or</p>
          {/* A plain link, not a client-side one: this leaves the site for Google. */}
          <a href="/sign-in/google" className={ui.buttonQuiet} style={{ height: 52, gap: 10 }}>
            <GoogleMark />
            Continue with Google
          </a>
        </>
      )}
    </form>
  );
}
