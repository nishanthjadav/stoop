"use client";

// An address box that suggests completions as you type. Arrow keys move through the
// list, Enter or a click picks one, Escape closes it. Without JavaScript, or when no
// suggestion fits, it is an ordinary text input.

import { useEffect, useId, useRef, useState } from "react";
import type { AddressSuggestion } from "@/lib/addresses";
import styles from "./AddressInput.module.css";

export default function AddressInput({
  name,
  defaultValue = "",
  placeholder = "Street address",
  className,
  id,
  ariaLabel,
  cityField = "city",
  required = false,
  submitOnPick = false,
  anchor = "input",
}: {
  name: string;
  defaultValue?: string;
  placeholder?: string;
  /** Class for the input itself, so it matches the form it sits in. */
  className: string;
  id?: string;
  ariaLabel?: string;
  /** Name of the city dropdown in the same form. Its current value decides which city is searched. */
  cityField?: string;
  required?: boolean;
  /** Submit the form as soon as a suggestion is picked (the main search does this). */
  submitOnPick?: boolean;
  /** "bar" hangs the list from the whole search bar instead of just the text box. */
  anchor?: "input" | "bar";
}) {
  const [value, setValue] = useState(defaultValue);
  const [items, setItems] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Shown in place of the browser's own "Please fill out this field" bubble.
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const cache = useRef(new Map<string, AddressSuggestion[]>());
  const latest = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const listId = useId();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  function lookup(text: string) {
    window.clearTimeout(timer.current);
    const request = ++latest.current;
    const query = text.trim();
    if (query.length < 3 || !/^\d/.test(query)) {
      setItems([]);
      close();
      return;
    }
    const field = input.current?.form?.elements.namedItem(cityField);
    const city = field instanceof HTMLSelectElement ? field.value : "";
    const key = `${city}|${query.toLowerCase()}`;
    const show = (list: AddressSuggestion[]) => {
      // Nothing to offer once the box already holds the only suggestion.
      const done = list.length === 1 && list[0].value.toLowerCase() === query.toLowerCase();
      setItems(list);
      setActive(-1);
      setOpen(list.length > 0 && !done);
    };
    const known = cache.current.get(key);
    if (known) {
      show(known);
      return;
    }
    timer.current = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/addresses?city=${encodeURIComponent(city)}&q=${encodeURIComponent(query)}`);
        if (!response.ok) return;
        const data = (await response.json()) as { suggestions: AddressSuggestion[] };
        cache.current.set(key, data.suggestions);
        // Ignore an answer that arrives after the text has moved on.
        if (request === latest.current) show(data.suggestions);
      } catch {
        // No suggestions is fine: the address can still be typed in full.
      }
    }, 120);
  }

  function pick(item: AddressSuggestion) {
    window.clearTimeout(timer.current);
    latest.current++;
    setValue(item.value);
    setItems([]);
    close();
    // Wait for the picked address to reach the input before the form reads it.
    if (submitOnPick) window.setTimeout(() => input.current?.form?.requestSubmit(), 0);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (items.length === 0) return;
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(event.key === "ArrowDown" ? 0 : items.length - 1);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + items.length + (current < 0 && step < 0 ? 1 : 0)) % items.length);
    } else if (event.key === "Enter" && open && active >= 0) {
      event.preventDefault();
      pick(items[active]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
    }
  }

  return (
    <span className={styles.wrap} data-anchor={anchor}>
      <input
        ref={input}
        id={id}
        className={className}
        type="text"
        name={name}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoComplete="off"
        // Password managers otherwise offer to fill or save this as part of a personal identity.
        data-1p-ignore=""
        data-lpignore="true"
        data-form-type="other"
        maxLength={200}
        required={required}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={problem ? true : undefined}
        onChange={(event) => {
          setProblem(null);
          setValue(event.target.value);
          lookup(event.target.value);
        }}
        onInvalid={(event) => {
          // Cancelling this keeps the browser's bubble away; the form still does not submit.
          event.preventDefault();
          close();
          setProblem("Enter a street address");
          input.current?.focus();
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      {problem && !open && (
        <span role="alert" className={`${styles.message} fade`}>
          {problem}
        </span>
      )}
      {open && (
        <ul id={listId} role="listbox" aria-label="Suggested addresses" className={`${styles.list} fade`}>
          {items.map((item, index) => (
            <li
              key={item.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? styles.optionActive : styles.option}
              // Keep focus in the text box so a click picks the address instead of closing the list.
              onPointerDown={(event) => event.preventDefault()}
              onPointerMove={() => setActive(index)}
              onClick={() => pick(item)}
            >
              <span className={styles.primary}>{item.primary}</span>
              {item.secondary && <span className={styles.secondary}>{item.secondary}</span>}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
