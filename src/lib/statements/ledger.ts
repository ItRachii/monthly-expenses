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

/** Lines grouped by the month of their own date, newest month first. */
export function groupByMonth(lines: LedgerLine[]): { month: string; lines: LedgerLine[]; charged: number }[] {
  const by = new Map<string, LedgerLine[]>();
  for (const l of lines) {
    const m = l.date.slice(0, 7);
    const list = by.get(m);
    if (list) list.push(l);
    else by.set(m, [l]);
  }
  return [...by.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([month, ls]) => ({
      month,
      lines: ls,
      charged: round2(ls.reduce((s, l) => s + (l.credit ? 0 : l.amount), 0)),
    }));
}

export interface IncomingLine { index: number; date: string; amount: number; key: string }
export interface StoredLine {
  id: number; date: string; amount: number; importKey: string | null;
  statementId: number; hasExpense: boolean; notMine: boolean;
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
 * amount, the nth row to the nth line in id order. Pairing is one to one.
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
    const hit = byKey.get(row.key)?.find((s) => !taken.has(s.id));
    if (hit) { update.set(row.index, hit.id); taken.add(hit.id); }
  }

  for (const row of incoming) {
    if (update.has(row.index)) continue;
    const hit = lines.find((s) => !taken.has(s.id) && s.date === row.date && paise(s.amount) === paise(row.amount));
    if (hit) { update.set(row.index, hit.id); taken.add(hit.id); }
  }

  const create = incoming.filter((r) => !update.has(r.index)).map((r) => r.index);
  const remove = lines
    .filter((s) => !taken.has(s.id) && s.statementId === statementId && !s.hasExpense && !s.notMine)
    .map((s) => s.id);
  return { update, create, remove };
}

/** Who a Not mine row is for: trimmed, spaces collapsed, 40 at most. Null when empty. */
export function cleanNotMineName(raw: string): string | null {
  // Control characters count as spaces.
  const s = String(raw ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, 40).trim();
  return s ? s : null;
}

/** A loan's figures as a statement summary gave them. */
export interface LoanSummaryPayload { last4: string; type: string | null; bookedOn: string | null; amount: number | null; tenureMonths: number | null; ratePct: number | null; principalOutstanding: number | null; remainingMonths: number | null }

/** What a statement needs before any line is saved. An error sentence, or null. */
export function validateStatementHeader(h: { bank: string; last4: string; period: string }): string | null {
  if (!/^\d{4}$/.test(h.last4)) return "Enter the last four digits of the card.";
  if (!/^\d{4}-\d{2}$/.test(h.period)) return "Pick the statement month.";
  if (h.bank !== "hdfc" && h.bank !== "icici" && h.bank !== "unknown") return "Unknown bank.";
  return null;
}
