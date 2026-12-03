// Pure logic for the card spends ledger: line shape, status, totals and
// filters. No database, no server-only or browser-only imports.
import { round2 } from "../format";
import type { ForeignInfo, PartKind, RowKind, StatementRow } from "./types";

/** What the browser sends for one statement row. No references or keys in parts. */
export interface LinePayload {
  position: number; kind: RowKind; date: string; description: string;
  amount: number; credit: boolean;
  parts: { kind: PartKind; label: string; amount: number }[];
  foreign: ForeignInfo | null; instalment: string | null;
  loanKey: string | null; loanLast4: string | null; instalmentNo: number | null;
  category: string; occurrence: number; untracedRefKey: string | null;
}

/** A stored line as the ledger shows it. */
export interface LedgerLine extends Omit<LinePayload, "occurrence" | "untracedRefKey"> {
  id: number; statementId: number; cardId: string; period: string;
  gstPending: boolean;
  expense: { id: number; group: { id: string; name: string } | null; canEdit: boolean } | null;
  linked: boolean; notMineFor: string | null;
}

export type LineStatus =
  | { kind: "credit" } | { kind: "personal" } | { kind: "group"; id: string; name: string }
  | { kind: "notMine"; for: string } | { kind: "notAdded" };

export interface LedgerTotals { charged: number; personal: number; groups: number; notMine: number; notAdded: number }

export interface LedgerFilter {
  cardId: string | null; month: string | null; // "MM" or null
  status: "all" | "personal" | "notMine" | "notAdded" | { groupId: string };
  kind: RowKind | "all"; search: string;
}

export function rowToLine(row: StatementRow, position: number, occurrence: number): LinePayload {
  return {
    position,
    kind: row.kind,
    date: row.date,
    description: row.description,
    amount: row.total,
    credit: row.credit,
    // Reference tokens and keys stay behind.
    parts: row.parts.map((x) => ({ kind: x.kind, label: x.label, amount: x.amount })),
    foreign: row.foreign,
    instalment: row.installment,
    loanKey: row.loan?.key ?? null,
    loanLast4: row.loan?.last4 ?? null,
    instalmentNo: row.loan?.instalmentNo ?? null,
    category: row.category,
    occurrence,
    untracedRefKey: row.untraced ? row.taxRefKey : null,
  };
}

/** A credit is never anything else. An expense that was deleted is Not added again. */
export function statusOf(line: LedgerLine): LineStatus {
  if (line.credit) return { kind: "credit" };
  if (line.expense) {
    return line.expense.group
      ? { kind: "group", id: line.expense.group.id, name: line.expense.group.name }
      : { kind: "personal" };
  }
  if (line.notMineFor !== null) return { kind: "notMine", for: line.notMineFor };
  return { kind: "notAdded" };
}

export function canSelect(line: LedgerLine): boolean {
  return statusOf(line).kind === "notAdded";
}

/** Credits are in no total. Not added and Not mine never count as Personal or Groups. */
export function ledgerTotals(lines: LedgerLine[]): LedgerTotals {
  const t: LedgerTotals = { charged: 0, personal: 0, groups: 0, notMine: 0, notAdded: 0 };
  for (const l of lines) {
    const s = statusOf(l);
    if (s.kind === "credit") continue;
    t.charged += l.amount;
    if (s.kind === "personal") t.personal += l.amount;
    else if (s.kind === "group") t.groups += l.amount;
    else if (s.kind === "notMine") t.notMine += l.amount;
    else t.notAdded += l.amount;
  }
  return {
    charged: round2(t.charged), personal: round2(t.personal), groups: round2(t.groups),
    notMine: round2(t.notMine), notAdded: round2(t.notAdded),
  };
}

export function filterLines(lines: LedgerLine[], f: LedgerFilter): LedgerLine[] {
  const q = f.search.trim().toLowerCase();
  return lines.filter((l) => {
    if (f.cardId !== null && l.cardId !== f.cardId) return false;
    // A row files under its own date, not the statement period.
    if (f.month !== null && l.date.slice(5, 7) !== f.month) return false;
    if (f.kind !== "all" && l.kind !== f.kind) return false;
    if (q && !l.description.toLowerCase().includes(q)) return false;
    if (f.status === "all") return true;
    const s = statusOf(l);
    if (f.status === "personal") return s.kind === "personal";
    if (f.status === "notMine") return s.kind === "notMine";
    if (f.status === "notAdded") return s.kind === "notAdded";
    return s.kind === "group" && s.id === f.status.groupId;
  });
}

export interface IncomingLine { index: number; date: string; amount: number; key: string; credit: boolean }
export interface StoredLine {
  id: number; date: string; amount: number; importKey: string | null;
  statementId: number; hasExpense: boolean; notMine: boolean; credit: boolean;
}
export interface MatchPlan {
  /** incoming index -> stored line id to update in place */
  update: Map<number, number>;
  /** incoming indexes with no stored line */
  create: number[];
  /** stored line ids of this statement the file no longer has, safe to delete */
  remove: number[];
}

const paise = (n: number) => Math.round(n * 100);

/**
 * Lands each incoming row on the line already on file for that spend.
 * Pass one pairs by import key. Pass two pairs what is left by day and
 * amount, the nth row to the nth line in id order. Pairing is one to one,
 * and a credit only ever pairs with a credit.
 */
export function matchLines(incoming: IncomingLine[], stored: StoredLine[], statementId: number): MatchPlan {
  const lines = [...stored].sort((a, b) => a.id - b.id);
  const update = new Map<number, number>();
  const taken = new Set<number>();

  const byKey = new Map<string, StoredLine[]>();
  for (const s of lines) {
    if (s.importKey === null) continue;
    const list = byKey.get(s.importKey);
    if (list) list.push(s);
    else byKey.set(s.importKey, [s]);
  }
  for (const row of incoming) {
    const hit = byKey.get(row.key)?.find((s) => !taken.has(s.id) && s.credit === row.credit);
    if (hit) { update.set(row.index, hit.id); taken.add(hit.id); }
  }

  for (const row of incoming) {
    if (update.has(row.index)) continue;
    const hit = lines.find((s) => !taken.has(s.id) && s.credit === row.credit && s.date === row.date && paise(s.amount) === paise(row.amount));
    if (hit) { update.set(row.index, hit.id); taken.add(hit.id); }
  }

  const create = incoming.filter((r) => !update.has(r.index)).map((r) => r.index);
  const remove = lines
    .filter((s) => !taken.has(s.id) && s.statementId === statementId && !s.hasExpense && !s.notMine)
    .map((s) => s.id);
  return { update, create, remove };
}

/** What a statement's lines come to, for the Cards & statements tab. */
export interface StatementCounts {
  /** Every line filed under the statement, credits too. */
  rows: number;
  added: number;
  notMine: number;
  /** Charges with no expense and no Not mine mark. */
  notAdded: number;
  /** Only the rows once added are on file: a statement imported before lines were saved. */
  partial: boolean;
}

/** Counts each statement's lines. A legacy line has an expense and no parts. */
export function countStatementLines(
  lines: { statementId: number; hasExpense: boolean; notMine: boolean; credit: boolean; hasParts: boolean }[],
): Map<number, StatementCounts> {
  const out = new Map<number, StatementCounts>();
  for (const l of lines) {
    let c = out.get(l.statementId);
    if (!c) {
      c = { rows: 0, added: 0, notMine: 0, notAdded: 0, partial: true };
      out.set(l.statementId, c);
    }
    c.rows++;
    if (l.hasExpense) c.added++;
    else if (l.notMine) c.notMine++;
    else if (!l.credit) c.notAdded++;
    if (!l.hasExpense || l.hasParts) c.partial = false;
  }
  return out;
}

/** "42 rows · 30 added · 2 not mine · 10 not added". Zero parts are left out, except rows. */
export function statementCountsText(c: StatementCounts): string {
  const parts = [`${c.rows} row${c.rows === 1 ? "" : "s"}`];
  if (c.added > 0) parts.push(`${c.added} added`);
  if (c.notMine > 0) parts.push(`${c.notMine} not mine`);
  if (c.notAdded > 0) parts.push(`${c.notAdded} not added`);
  return parts.join(" · ");
}

/** Who a Not mine row is for: trimmed, spaces collapsed, 40 at most. Null when empty. */
export function cleanNotMineName(raw: string): string | null {
  // Control characters count as spaces.
  const s = String(raw ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, 40).trim();
  return s ? s : null;
}

/** A loan's figures as a statement summary gave them. */
export interface LoanSummaryPayload { last4: string; type: string | null; bookedOn: string | null; amount: number | null; tenureMonths: number | null; ratePct: number | null; principalOutstanding: number | null; remainingMonths: number | null }

/** The summary for a loan by its last four digits. Null when none or more than one share them. */
export function loanSummaryFor(loanLast4: string | null, summaries: LoanSummaryPayload[]): LoanSummaryPayload | null {
  if (!loanLast4) return null;
  const hits = summaries.filter((s) => s.last4 === loanLast4);
  return hits.length === 1 ? hits[0] : null;
}

/** The tenure in an instalment text: "3 of 12" gives 12. */
export function tenureFromInstalment(text: string | null): number | null {
  const m = /^\s*\d+\s+of\s+(\d+)\s*$/i.exec(text ?? "");
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 600 ? n : null;
}

export interface LoanProgress {
  paidCount: number; tenure: number | null; monthly: number;
  paid: { principal: number; interest: number; gst: number; total: number };
  /** YYYY-MM of the last instalment, or null when the tenure is unknown. */
  endsOn: string | null; active: boolean;
}

/** YYYY-MM moved by n months. */
function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Where a loan stands, from its instalments on record (any order). */
export function loanProgress(
  instalments: { instalmentNo: number | null; date: string; principal: number; interest: number; gst: number | null; period: string }[],
  tenure: number | null,
  latestCardPeriod: string | null,
): LoanProgress {
  const sorted = [...instalments].sort((a, b) => a.date.localeCompare(b.date));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  let principal = 0, interest = 0, gst = 0;
  for (const i of sorted) { principal += i.principal; interest += i.interest; gst += i.gst ?? 0; }
  principal = round2(principal); interest = round2(interest); gst = round2(gst);
  const paidCount = sorted.length;
  const endsOn = first && tenure !== null ? addMonths(first.date.slice(0, 7), tenure - 1 - ((first.instalmentNo ?? 1) - 1)) : null;
  // The latest instalment is the last one billed in its own period.
  const lastOfPeriod = !!last && sorted.every((i) => i.period !== last.period || i.date <= last.date);
  const active = !!last && last.period === latestCardPeriod && (tenure === null || paidCount < tenure || lastOfPeriod);
  return {
    paidCount, tenure, monthly: last ? round2(last.principal + last.interest) : 0,
    paid: { principal, interest, gst, total: round2(principal + interest + gst) }, endsOn, active,
  };
}

/** What a statement needs before any line is saved. An error sentence, or null. */
export function validateStatementHeader(h: { bank: string; last4: string; period: string }): string | null {
  if (!/^\d{4}$/.test(h.last4)) return "Enter the last four digits of the card.";
  if (!/^\d{4}-\d{2}$/.test(h.period)) return "Pick the statement month.";
  if (h.bank !== "hdfc" && h.bank !== "icici" && h.bank !== "unknown") return "Unknown bank.";
  return null;
}

/**
 * How full a loan's progress bar is, 0 to 1: instalments paid out of its
 * length when that is known, else principal paid out of principal paid
 * plus what is still outstanding. Null when neither is known.
 */
export function loanBarFraction(p: { paidCount: number; tenure: number | null; principalPaid: number; outstanding: number | null }): number | null {
  if (p.tenure !== null && p.tenure > 0) return Math.min(1, p.paidCount / p.tenure);
  if (p.outstanding !== null && p.principalPaid + p.outstanding > 0) return Math.min(1, p.principalPaid / (p.principalPaid + p.outstanding));
  return null;
}

/** Where every instalment of a loan went, when they all went the same way; null when mixed or unknown. */
export function sharedStatus(statuses: (LineStatus | null)[]): LineStatus | null {
  if (statuses.length === 0 || statuses.some((s) => s === null)) return null;
  const first = statuses[0]!;
  const key = (s: LineStatus) => (s.kind === "group" ? `group:${s.id}` : s.kind === "notMine" ? `notMine:${s.for}` : s.kind);
  return statuses.every((s) => key(s!) === key(first)) ? first : null;
}

/**
 * The day a loan's first instalment was (or would have been) billed: the
 * earliest instalment on file, moved back by its number. "#4" on 22 Nov
 * started on 22 Aug. A day past the month's end clamps to its last day.
 */
export function loanStartDate(firstDate: string, firstNo: number | null): string {
  const back = firstNo !== null && firstNo > 1 ? firstNo - 1 : 0;
  if (back === 0) return firstDate;
  const [y, m, d] = firstDate.split("-").map(Number);
  const t = y * 12 + (m - 1) - back;
  const ny = Math.floor(t / 12);
  const nm = (t % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** A processing fee charged when a loan was booked, with the GST on it. */
export interface FeeCharge {
  id: number;
  cardId: string;
  /** YYYY-MM-DD. */
  date: string;
  fee: number;
  gst: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * Which loan each processing fee belongs to. A fee prints no loan number, so
 * it goes to the loan on the same card whose first instalment falls on or
 * within 45 days after it; the nearest such start wins. A fee no loan
 * claims, or two loans claim equally, is left loose rather than guessed.
 */
export function feesByLoan(
  fees: FeeCharge[],
  loans: { loanKey: string; cardId: string | null; start: string }[],
): { byLoan: Map<string, FeeCharge[]>; loose: FeeCharge[] } {
  const byLoan = new Map<string, FeeCharge[]>();
  const loose: FeeCharge[] = [];
  for (const f of fees) {
    const near = loans
      .filter((l) => l.cardId === f.cardId)
      .map((l) => ({ l, gap: days(f.date, l.start) }))
      .filter((x) => x.gap >= 0 && x.gap <= 45)
      .sort((a, b) => a.gap - b.gap);
    if (near.length === 0 || (near.length > 1 && near[1].gap === near[0].gap)) {
      loose.push(f);
      continue;
    }
    const key = near[0].l.loanKey;
    byLoan.set(key, [...(byLoan.get(key) ?? []), f]);
  }
  return { byLoan, loose };
}
