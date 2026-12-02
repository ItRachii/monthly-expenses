// The calendar month picker's layout: which years it can show and, for a
// year, its twelve months with the ones that may be picked. Pure, so the
// rule is tested without a browser.
import { MONTH_SHORT } from "./format";

export interface MonthCell {
  /** YYYY-MM. */
  month: string;
  /** "Jan". */
  label: string;
  enabled: boolean;
}

/** The years the allowed months fall in, oldest first. */
export function pickerYears(allowed: string[]): number[] {
  return [...new Set(allowed.map((m) => Number(m.slice(0, 4))))].sort((a, b) => a - b);
}

/** A year's twelve months, January first; only the allowed ones are enabled. */
export function monthGrid(year: number, allowed: string[]): MonthCell[] {
  const ok = new Set(allowed);
  return MONTH_SHORT.map((label, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    return { month, label, enabled: ok.has(month) };
  });
}
