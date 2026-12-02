"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { monthLabel } from "@/lib/format";
import { monthGrid, pickerYears } from "@/lib/monthGrid";
import { CalendarIcon, ChevronRightIcon } from "@/components/Icons";

const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * A calendar drop-down for picking a month and year: a button showing the
 * month, which opens a year with arrows and its twelve months in a grid.
 * Only the months in `months` can be picked; the rest show greyed out.
 *
 * - `variant="field"` looks like a form field; `"text"` is the month in
 *   plain text, for a heading between arrows.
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
}: {
  months: string[];
  value: string;
  onChange: (month: string) => void;
  /** What is being picked, for screen readers. */
  label?: string;
  variant?: "field" | "text";
  inline?: boolean;
  align?: "start" | "center";
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(value.slice(0, 4)));
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const popId = useId();

  const years = pickerYears(months);
  const firstYear = years[0] ?? year;
  const lastYear = years[years.length - 1] ?? year;
  const cells = monthGrid(year, months);

  // Opening shows the picked month's year and puts focus on that month.
  function show() {
    setYear(Number(value.slice(0, 4)));
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const target =
      gridRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
      gridRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    target?.focus();
  }, [open, year]);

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

  function pick(month: string) {
    onChange(month);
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
      ? "select inline-flex w-auto min-w-[8.5rem] shrink-0 items-center gap-2 text-left"
      : "inline-flex min-w-[7rem] items-center justify-center gap-1.5 rounded-md px-2 py-1 font-medium hover:bg-ink/5";
  const place = inline ? "mt-2 w-full max-w-xs" : `absolute top-full z-30 mt-1 w-64 ${align === "center" ? "left-1/2 -translate-x-1/2" : "left-0"}`;

  return (
    <div ref={wrapRef} className={inline ? "w-full" : "relative inline-block"}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClass}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={`${label}: ${monthLabel(value)}`}
        onClick={() => (open ? setOpen(false) : show())}
      >
        {variant === "field" ? <CalendarIcon className="h-4 w-4 text-muted" /> : null}
        <span>{monthLabel(value)}</span>
        {variant === "text" ? <CalendarIcon className="h-4 w-4 text-muted" /> : null}
      </button>

      {open ? (
        <div id={popId} role="dialog" aria-label={`Choose ${label.toLowerCase()}`} className={`${place} card p-3 shadow-lg`} onKeyDown={onKeyDown}>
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
        </div>
      ) : null}
    </div>
  );
}
