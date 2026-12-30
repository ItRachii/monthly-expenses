"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ALL_MONTHS, monthGrid, pickerLabel, pickerYearOf, pickerYears } from "@/lib/monthGrid";
import { CalendarIcon, ChevronRightIcon } from "@/components/Icons";

export { ALL_MONTHS };

const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * The app's one month picker: a button showing the month, which opens a
 * calendar of a year with arrows and its twelve months in a grid. Only the
 * months in `months` can be picked; the rest show greyed out.
 *
 * Values: "YYYY-MM" for a month. Where a screen offers them, `ALL_MONTHS`
 * for every month (`allLabel`) and "YYYY" for a whole year (`yearChoice`).
 * An empty value shows the `placeholder`.
 *
 * Layout:
 * - `variant="field"` looks like a form field; `"text"` is the month in
 *   plain text, for a heading between arrows.
 * - `align` lines the calendar up with the button's start, centre or end;
 *   use "end" for a button at the right of a toolbar.
 * - `inline` opens the calendar in the flow of the page instead of over
 *   it, for places that clip overlays, such as a popup.
 *
 * Keyboard: the arrow keys move between months, Page Up and Page Down
 * change the year, Enter picks, Escape closes.
 */
export function MonthPicker({
  months,
  value,
  onChange,
  label = "Month",
  variant = "field",
  inline = false,
  align = "start",
  allLabel,
  yearChoice = false,
  years: extraYears = [],
  placeholder,
  disabled = false,
  className = "",
}: {
  months: string[];
  value: string;
  onChange: (value: string) => void;
  /** What is being picked, for screen readers. */
  label?: string;
  variant?: "field" | "text";
  inline?: boolean;
  align?: "start" | "center" | "end";
  /** Offers "every month" with this wording, as the value `ALL_MONTHS`. */
  allLabel?: string;
  /** Offers the whole of the year on show, as the value "YYYY". */
  yearChoice?: boolean;
  /** Years the calendar can show besides those of `months`. */
  years?: string[];
  placeholder?: string;
  disabled?: boolean;
  /** Extra classes for the button. */
  className?: string;
}) {
  const yearList = pickerYears(months, extraYears);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => pickerYearOf(value, yearList));
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  // Sideways nudge that keeps the open calendar on screen, in pixels.
  const [shift, setShift] = useState(0);

  const firstYear = yearList[0] ?? year;
  const lastYear = yearList[yearList.length - 1] ?? year;
  const cells = monthGrid(year, months);
  const text = pickerLabel(value, { allLabel, placeholder });

  // Opening shows the picked value's year and puts focus on the picked month.
  function show() {
    setYear(pickerYearOf(value, yearList));
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const target =
      gridRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
      wrapRef.current?.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-pressed="true"]') ??
      gridRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    target?.focus();
  }, [open, year]);

  // On a narrow screen a toolbar can wrap the button to either edge: move
  // the calendar back inside the screen, with a small margin.
  useLayoutEffect(() => {
    if (!open || inline || !popRef.current) {
      setShift(0);
      return;
    }
    const r = popRef.current.getBoundingClientRect();
    const margin = 8;
    const base = r.left - shift;
    const right = base + r.width;
    const max = document.documentElement.clientWidth - margin;
    setShift(base < margin ? margin - base : right > max ? max - right : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, inline]);

  // A press anywhere outside closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function pick(next: string) {
    if (next !== value) onChange(next);
    close();
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      // Kept from a surrounding popup, which would close too.
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      setYear((y) => Math.min(lastYear, Math.max(firstYear, y + (e.key === "PageUp" ? -1 : 1))));
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    if (step === undefined) return;
    const buttons = [...(gridRef.current?.querySelectorAll<HTMLButtonElement>("button[data-month]") ?? [])];
    const at = buttons.findIndex((b) => b === document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    // The next pickable month in that direction, within this year.
    for (let i = at + step; i >= 0 && i < buttons.length; i += step) {
      if (!buttons[i].disabled) {
        buttons[i].focus();
        return;
      }
    }
  }

  const triggerClass =
    variant === "field"
      ? "select inline-flex w-auto min-w-[8.5rem] shrink-0 items-center gap-2 whitespace-nowrap text-left disabled:opacity-60"
      : "inline-flex min-w-[7rem] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 font-medium hover:bg-ink/5 disabled:opacity-60";
  const side = align === "center" ? "left-1/2 -translate-x-1/2" : align === "end" ? "right-0" : "left-0";
  const place = inline ? "mt-2 w-full max-w-xs" : `absolute top-full z-30 mt-1 w-64 ${side}`;
  const yearValue = String(year);
  const footer = allLabel !== undefined || yearChoice;
  const choice = (on: boolean) => `flex-1 rounded-md px-2 py-1.5 text-sm transition ${on ? "bg-primary font-semibold text-white" : "text-primary-light hover:bg-ink/5"}`;

  return (
    <div ref={wrapRef} className={inline ? "w-full" : "relative inline-block"}>
      <button
        ref={triggerRef}
        type="button"
        className={`${triggerClass} ${className}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={`${label}: ${text}`}
        onClick={() => (open ? setOpen(false) : show())}
      >
        {variant === "field" ? <CalendarIcon className="h-4 w-4 shrink-0 text-muted" /> : null}
        <span className={value === "" ? "text-muted" : ""}>{text}</span>
        {variant === "text" ? <CalendarIcon className="h-4 w-4 text-muted" /> : null}
      </button>

      {open ? (
        <div
          ref={popRef}
          id={popId}
          role="dialog"
          aria-label={`Choose ${label.toLowerCase()}`}
          className={`${place} card p-3 shadow-lg`}
          style={shift ? { translate: `${shift}px 0` } : undefined}
          onKeyDown={onKeyDown}
        >
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className="icon-btn" disabled={year <= firstYear} onClick={() => setYear((y) => y - 1)} aria-label="Previous year">
              <ChevronRightIcon className="h-5 w-5 rotate-180" />
            </button>
            <span className="font-semibold tabular-nums" aria-live="polite">
              {year}
            </span>
            <button type="button" className="icon-btn" disabled={year >= lastYear} onClick={() => setYear((y) => y + 1)} aria-label="Next year">
              <ChevronRightIcon className="h-5 w-5" />
            </button>
          </div>
          <div ref={gridRef} className="grid grid-cols-3 gap-1.5">
            {cells.map((c, i) => {
              const on = c.month === value;
              return (
                <button
                  key={c.month}
                  type="button"
                  data-month={c.month}
                  disabled={!c.enabled}
                  aria-pressed={on}
                  aria-label={`${FULL[i]} ${year}`}
                  onClick={() => pick(c.month)}
                  className={`rounded-md py-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-35 ${
                    on ? "bg-primary font-semibold text-white" : "hover:bg-ink/5"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
          {footer ? (
            <div className="mt-2 flex gap-1.5 border-t border-ink/10 pt-2">
              {yearChoice ? (
                <button type="button" aria-pressed={value === yearValue} className={choice(value === yearValue)} onClick={() => pick(yearValue)}>
                  All of {year}
                </button>
              ) : null}
              {allLabel !== undefined ? (
                <button type="button" aria-pressed={value === ALL_MONTHS} className={choice(value === ALL_MONTHS)} onClick={() => pick(ALL_MONTHS)}>
                  {allLabel}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
