// The calendar month picker's rules: which years it can show, a year's
// twelve months with the ones that may be picked, and what its button says.
// Pure, so they are tested without a browser.
import { MONTH_SHORT, monthLabel } from "./format";

/** The picker's value for "every month", where a screen offers it. */
export const ALL_MONTHS = "all";

export interface MonthCell {
  /** YYYY-MM. */
  month: string;
  /** "Jan". */
  label: string;
  enabled: boolean;
}

/** The years the allowed months (and any extra years) fall in, oldest first. */
export function pickerYears(allowed: string[], extraYears: string[] = []): number[] {
  return [...new Set([...allowed.map((m) => Number(m.slice(0, 4))), ...extraYears.map(Number)])].sort((a, b) => a - b);
}

/** A year's twelve months, January first; only the allowed ones are enabled. */
export function monthGrid(year: number, allowed: string[]): MonthCell[] {
  const ok = new Set(allowed);
  return MONTH_SHORT.map((label, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    return { month, label, enabled: ok.has(month) };
  });
}

/**
 * What the picker's button says for a value: "Nov 2026" for a month,
 * "All of 2026" for a whole year, the all-months label, or the placeholder
 * when nothing is picked yet.
 */
export function pickerLabel(value: string, o: { allLabel?: string; placeholder?: string }): string {
  if (value === ALL_MONTHS) return o.allLabel ?? "All months";
  if (/^\d{4}$/.test(value)) return `All of ${value}`;
  if (/^\d{4}-\d{2}$/.test(value)) return monthLabel(value);
  return o.placeholder ?? "Pick a month";
}

/** The year the calendar opens on: the value's own, else the latest it can show. */
export function pickerYearOf(value: string, years: number[]): number {
  if (/^\d{4}/.test(value)) return Number(value.slice(0, 4));
  return years[years.length - 1] ?? new Date().getUTCFullYear();
}

/** Every month of the given years, up to and including `currentMonth`, newest first. */
export function monthsThrough(years: string[], currentMonth: string): string[] {
  const out: string[] = [];
  for (const y of years) {
    for (let m = 1; m <= 12; m++) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      if (key <= currentMonth) out.push(key);
    }
  }
  return out.sort((a, b) => b.localeCompare(a));
}
