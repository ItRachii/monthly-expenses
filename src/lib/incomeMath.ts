// Pure income/savings math shared by server pages and client components.
// Must stay free of server-only and client-only imports.

import { round2 } from "./settlementMath";

/** One income change: `amount` applies from `month` (YYYY-MM) onwards. */
export interface IncomeEntry {
  month: string;
  amount: number;
}

/**
 * Income for a month: the latest entry on or before it. Months before the
 * first entry use the first amount, so setting an income for the first time
 * also covers the history already in the app. Null when no income is set.
 * `history` must be sorted oldest first.
 */
export function incomeForMonth(history: IncomeEntry[], month: string): number | null {
  if (history.length === 0) return null;
  let amount = history[0].amount;
  for (const e of history) {
    if (e.month > month) break;
    amount = e.amount;
  }
  return amount;
}

/**
 * What was saved, as a whole-number percent of the month's income: 85 means
 * 85% of income left over, -12 means 12% more spent than earned. Null
 * without a positive income. Shown instead of the income itself, which only
 * the profile page reveals; the whole number keeps the income from being
 * worked back out exactly from the amount spent. Floored at SAVINGS_FLOOR,
 * since a large overspend on a small income would pin the income down.
 */
export function savingsPercent(income: number | null, spent: number): number | null {
  if (income === null || !(income > 0)) return null;
  const pct = Math.max(SAVINGS_FLOOR, Math.round(((income - spent) / income) * 100));
  return pct === 0 ? 0 : pct;
}

/** Lowest savings percent shown; at the floor the text says "over 999%". */
export const SAVINGS_FLOOR = -999;

/** Savings percent per month, for the months given; months without income are left out. */
export function savingsByMonth(
  history: IncomeEntry[],
  items: IncomeItem[],
  personal: { date: string; amount: number }[],
  groupShares: Record<string, number>,
  months: string[],
): Record<string, number> {
  const personalBy = new Map<string, number>();
  for (const r of personal) {
    const m = r.date.slice(0, 7);
    personalBy.set(m, (personalBy.get(m) ?? 0) + r.amount);
  }
  const out: Record<string, number> = {};
  for (const m of months) {
    const pct = savingsPercent(totalForMonth(history, items, m), round2((personalBy.get(m) ?? 0) + (groupShares[m] ?? 0)));
    if (pct !== null) out[m] = pct;
  }
  return out;
}

export interface MonthFinance {
  income: number | null;
  /** Personal expenses in the month. */
  personal: number;
  /** Your share of every group's expenses in the month. */
  groups: number;
  spent: number;
  /** income - spent; null when no income is set. */
  savings: number | null;
}

export function monthFinance(income: number | null, personal: number, groups: number): MonthFinance {
  const spent = round2(personal + groups);
  return {
    income,
    personal: round2(personal),
    groups: round2(groups),
    spent,
    savings: income === null ? null : round2(income - spent),
  };
}

/** "Remind me later" comes back on the next sign-in, or after this long. */
export const REMIND_LATER_MS = 24 * 60 * 60 * 1000;

export type IncomePrompt = "onboarding" | "popup" | "none";

/**
 * What to ask a user who has no income yet. New users onboard first;
 * existing users get a popup until they skip it, and "later" brings it back
 * on the next sign-in (or after REMIND_LATER_MS, since sessions last weeks).
 */
export function incomePromptFor(
  user: { incomePrompt: string | null; incomePromptAt: Date | null; lastSignInAt: Date | null },
  hasIncome: boolean,
  now: Date,
): IncomePrompt {
  if (hasIncome) return "none";
  switch (user.incomePrompt) {
    case "onboarding":
      return "onboarding";
    case "skipped":
      return "none";
    case "later": {
      const at = user.incomePromptAt?.getTime() ?? 0;
      const signedInSince = (user.lastSignInAt?.getTime() ?? 0) > at;
      return signedInSince || now.getTime() - at >= REMIND_LATER_MS ? "popup" : "none";
    }
    default:
      return "popup";
  }
}

/** Months an income change can apply from: this month and the `count` before it, newest first. */
export function incomeMonthOptions(currentMonth: string, count = 24): string[] {
  const [y, m] = currentMonth.split("-").map(Number);
  return Array.from({ length: count + 1 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export const INCOME_KINDS = ["regular", "bonus", "interest", "gift", "returns", "other"] as const;
export type IncomeKind = (typeof INCOME_KINDS)[number];

export const INCOME_KIND_LABELS: Record<IncomeKind, string> = {
  regular: "Regular (this month only)",
  bonus: "Bonus or award",
  interest: "Interest",
  gift: "Gift",
  returns: "Investment returns",
  other: "Other",
};

/** One dated income entry for a month (YYYY-MM). */
export interface IncomeItem {
  id: number;
  month: string;
  kind: IncomeKind;
  amount: number;
  note: string | null;
}

/** The month's own regular entry if there is one, else the repeating income. */
export function regularForMonth(history: IncomeEntry[], items: IncomeItem[], month: string): number | null {
  const own = items.find((i) => i.month === month && i.kind === "regular");
  return own ? own.amount : incomeForMonth(history, month);
}

/** Sum of the month's non-regular entries. */
export function extrasForMonth(items: IncomeItem[], month: string): number {
  return round2(items.filter((i) => i.month === month && i.kind !== "regular").reduce((s, i) => s + i.amount, 0));
}

/** Regular plus extras; null only when there is no regular income and no extras. */
export function totalForMonth(history: IncomeEntry[], items: IncomeItem[], month: string): number | null {
  const regular = regularForMonth(history, items, month);
  const hasExtras = items.some((i) => i.month === month && i.kind !== "regular");
  if (regular === null && !hasExtras) return null;
  return round2((regular ?? 0) + extrasForMonth(items, month));
}

export function previousMonth(month: string): string {
  return incomeMonthOptions(month, 1)[1];
}

/**
 * Where to pin a zero repeating income when the first one is set, or null.
 * A first income covers every earlier month, so a user who already had
 * entries before `fromMonth` would see those months change; a zero at the
 * month before keeps them as they were. Without earlier entries, nothing.
 */
export function pinZeroBefore(history: IncomeEntry[], items: IncomeItem[], fromMonth: string): string | null {
  if (history.length > 0 || !items.some((i) => i.month < fromMonth)) return null;
  return previousMonth(fromMonth);
}

/**
 * The month to ask "any other income?" about, or null. Asked once per month,
 * about the month just ended, and only when no other income prompt is showing.
 */
export function extraIncomeQuestion(
  asked: string | null,
  hasIncome: boolean,
  prompt: IncomePrompt,
  currentMonth: string,
): string | null {
  if (!hasIncome || prompt !== "none") return null;
  const prev = previousMonth(currentMonth);
  return asked === null || asked < prev ? prev : null;
}
