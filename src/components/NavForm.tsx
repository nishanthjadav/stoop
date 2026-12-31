"use client";

// A search form that goes to a page with its fields in the URL, and knows while that page
// is loading: the button says so and a thin bar runs along the top of the window. A plain
// form would leave the old page sitting there with no sign that anything is happening.

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { createPortal } from "react-dom";
import ui from "./ui.module.css";

/** `navigate(href)` goes to a page; `pending` stays true until that page has rendered. */
export function usePendingNavigation(): [boolean, (href: string) => void] {
  const router = useRouter();
  const [pending, start] = useTransition();
  return [pending, (href) => start(() => router.push(href))];
}

/** The fields of a form as a query string, the way a browser would send them. */
export function formQuery(form: HTMLFormElement): string {
  const query = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string") query.append(name, value);
  }
  return query.toString();
}

/** The bar along the top of the window. Only render it while something is loading. */
export function ProgressBar() {
  // Attached to the page itself, so an animated parent cannot pull it out of the corner.
  return createPortal(<div className={ui.progress} role="progressbar" aria-label="Loading" />, document.body);
}

export default function NavForm({
  action,
  className,
  children,
  submit,
  pending: pendingLabel,
  buttonClassName,
  buttonStyle,
}: {
  /** The page to go to, e.g. "/report". */
  action: string;
  className?: string;
  children: React.ReactNode;
  /** The submit button's label, and what it says while the next page loads. */
  submit: string;
  pending: string;
  buttonClassName: string;
  buttonStyle?: React.CSSProperties;
}) {
  const [pending, navigate] = usePendingNavigation();
  return (
    // `action` is what the form does without JavaScript; with it, the submit is handled here.
    <form
      action={action}
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) navigate(`${action}?${formQuery(event.currentTarget)}`);
      }}
    >
      {children}
      <button type="submit" className={buttonClassName} style={buttonStyle} aria-busy={pending || undefined}>
        {pending ? pendingLabel : submit}
      </button>
      {pending && <ProgressBar />}
    </form>
  );
}
