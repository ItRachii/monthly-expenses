// Pure figures for the card budget and load review: what a statement spent
// against its budget, how much of the card's limit it used, how heavy the
// EMIs are against regular income, and which statements are due for a
// reminder. No database, no server-only or browser-only imports.
import { formatINR, MONTH_SHORT, round2 } from "./format";

/** One statement line as the review needs it. Credits count in nothing. */
export interface ReviewLine {
  statementId: number;
  amount: number;
  credit: boolean;
  kind: string;
  status: "personal" | "group" | "notMine" | "notAdded";
  category: string;
}

export interface StatementParts {
  personal: number;
  groups: number;
  notMine: number;
  notAdded: number;
}

/** A statement's charges split by where they went. Credits are left out. */
export function partsOf(lines: ReviewLine[]): StatementParts {
  const p = { personal: 0, groups: 0, notMine: 0, notAdded: 0 };
  for (const l of lines) {
    if (l.credit) continue;
    if (l.status === "personal") p.personal += l.amount;
    else if (l.status === "group") p.groups += l.amount;
    else if (l.status === "notMine") p.notMine += l.amount;
    else p.notAdded += l.amount;
  }
  return { personal: round2(p.personal), groups: round2(p.groups), notMine: round2(p.notMine), notAdded: round2(p.notAdded) };
}

/** What counts as spent: every charge except those marked Not mine. */
export function spentOf(parts: StatementParts): number {
  return round2(parts.personal + parts.groups + parts.notAdded);
}

/**
 * The budget for a statement period: the latest one set on or before it.
 * The first budget also covers earlier statements. Null when none is set.
 */
export function budgetFor(budgets: { effectivePeriod: string; amount: number }[], period: string): number | null {
  if (budgets.length === 0) return null;
  const sorted = [...budgets].sort((a, b) => a.effectivePeriod.localeCompare(b.effectivePeriod));
  let amount = sorted[0].amount;
  for (const b of sorted) {
    if (b.effectivePeriod > period) break;
    amount = b.amount;
  }
  return amount;
}

export type BudgetVerdict =
  | { kind: "none" }
  | { kind: "onTrack"; pct: number }
  | { kind: "close"; pct: number }
  | { kind: "over"; by: number; pct: number };

/** Under 80% on track, 80% to 100% close, above that over. */
export function budgetVerdict(spent: number, budget: number | null): BudgetVerdict {
  if (budget === null || !(budget > 0)) return { kind: "none" };
  const ratio = spent / budget;
  const pct = Math.round(ratio * 100);
  if (ratio < 0.8) return { kind: "onTrack", pct };
  if (ratio <= 1) return { kind: "close", pct };
  return { kind: "over", by: round2(spent - budget), pct };
}

export type LimitVerdict = { kind: "na" } | { kind: "ok" | "heavy" | "veryHeavy"; pct: number };

/** Total due as a share of the credit limit. Above 30% heavy, above 50% very heavy. */
export function limitVerdict(totalDue: number | null, creditLimit: number | null): LimitVerdict {
  if (totalDue === null || creditLimit === null || !(creditLimit > 0)) return { kind: "na" };
  const ratio = Math.max(0, totalDue) / creditLimit;
  const pct = Math.round(ratio * 100);
  if (ratio > 0.5) return { kind: "veryHeavy", pct };
  if (ratio > 0.3) return { kind: "heavy", pct };
  return { kind: "ok", pct };
}

export interface EmiLoad {
  /** Every active loan's latest instalment, added up. */
  monthly: number;
  /** Whole percent of regular income, at most 100; null without regular income. */
  pct: number | null;
  /** Above 100%: shown as "over 100%" so income cannot be worked out from it. */
  over100: boolean;
  heavy: boolean;
}

/** EMIs against this month's regular income. Above 30% heavy. */
export function emiLoad(monthlies: number[], regularIncome: number | null): EmiLoad {
  const monthly = round2(monthlies.reduce((s, m) => s + m, 0));
  if (regularIncome === null || !(regularIncome > 0)) return { monthly, pct: null, over100: false, heavy: false };
  const ratio = monthly / regularIncome;
  return { monthly, pct: Math.min(100, Math.round(ratio * 100)), over100: ratio > 1, heavy: ratio > 0.3 };
}

/** Today's date in India, YYYY-MM-DD. Card bills here fall due on India dates. */
export function indiaDate(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** YYYY-MM-DD moved by n days. */
function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export interface DueCandidate {
  statementId: number;
  cardId: string;
  period: string;
  dueDate: string | null;
  totalDue: number | null;
}

/**
 * Statements to remind about today: each card's latest statement only, with
 * a due date and something to pay, not reminded before, from three days
 * before the due date up to and including it.
 */
export function dueToRemind(statements: DueCandidate[], sent: Set<number>, today: string): DueCandidate[] {
  const latest = new Map<string, DueCandidate>();
  for (const s of statements) {
    const seen = latest.get(s.cardId);
    if (!seen || s.period > seen.period) latest.set(s.cardId, s);
  }
  return [...latest.values()].filter(
    (s) =>
      s.dueDate !== null &&
      s.totalDue !== null &&
      s.totalDue > 0 &&
      !sent.has(s.statementId) &&
      addDays(s.dueDate, -3) <= today &&
      today <= s.dueDate,
  );
}

/** "HDFC ••7043: ₹52,300 due on 2 Dec". Paise only when there are any. */
export function dueReminderText(bank: string, last4: string, totalDue: number, dueDate: string): string {
  const [, m, d] = dueDate.split("-").map(Number);
  const amount = formatINR(totalDue).replace(/\.00$/, "");
  return `${bank.replace(/ Bank$/, "")} ••${last4}: ${amount} due on ${d} ${MONTH_SHORT[m - 1]}`;
}

/** "Over by ₹4,970.00", "Close", "On track", or null without a budget. */
export function budgetWords(v: BudgetVerdict): string | null {
  if (v.kind === "over") return `Over by ${formatINR(v.by)}`;
  if (v.kind === "close") return "Close";
  if (v.kind === "onTrack") return "On track";
  return null;
}

/** "Heavy", "Very heavy", or null when the limit is fine or unknown. */
export function limitWords(v: LimitVerdict): string | null {
  if (v.kind === "veryHeavy") return "Very heavy";
  if (v.kind === "heavy") return "Heavy";
  return null;
}

/** A statement's verdict in words, "Over by ₹4,970.00 · Heavy", or null when there is nothing to say. */
export function verdictWords(budget: BudgetVerdict, limit: LimitVerdict): string | null {
  const words = [budgetWords(budget), limitWords(limit)].filter((w): w is string => w !== null);
  return words.length > 0 ? words.join(" · ") : null;
}

/**
 * Whether a statement's saved rows are its whole bill, so its Spent can be
 * judged. False when only the rows once added are on file, or when no row
 * is on file though the bill had charges (imported before rows were kept).
 */
export function rowsKeptFor(counts: { partial: boolean } | undefined, billedCharges: number): boolean {
  return counts ? !counts.partial : !(billedCharges > 0);
}
