// Saves every row of a statement as a statement line, and reads them back
// for the ledger. No expenses are made here.
import { Prisma } from "@prisma/client";
import { prisma, type Db } from "./prisma";
import { gstLineageName } from "./statements/lineage";
import { cleanText, isValidAmount, isValidDateISO } from "./validate";
import { importKeyFor } from "./statementDuplicates";
import { countStatementLines, matchLines, type IncomingLine, type LedgerLine, type LinePayload, type StatementCounts, type StoredLine } from "./statements/ledger";
import type { Bank, ForeignInfo, RowKind } from "./statements/types";

export const MAX_LINES = 500;
const REF_KEY = /^r_[A-Za-z0-9_-]{16,64}$/;
const LOAN_KEY = /^l_[A-Za-z0-9_-]{16,64}$/;
const KINDS = ["domestic", "international", "emi"];
const MAX_PARTS = 12;
const MAX_POSITION = 10000;
const PART_KINDS = ["base", "principal", "interest", "markup", "gst", "fee"];

const fin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

type CleanLine = LinePayload;

/** Strips a line to what may be stored. An error sentence for the first bad one. */
export function cleanLines(input: LinePayload[]): CleanLine[] | string {
  if (!Array.isArray(input)) return "Nothing to save.";
  if (input.length > MAX_LINES) return `At most ${MAX_LINES} rows at a time.`;
  const out: CleanLine[] = [];
  for (const l of input) {
    const description = cleanText(String(l.description ?? ""), 200);
    if (!description) return "A row has no description.";
    if (!isValidDateISO(l.date)) return `Invalid date on "${description}".`;
    if (!isValidAmount(l.amount)) return `Invalid amount on "${description}".`;
    if (!KINDS.includes(l.kind)) return `Unknown row type on "${description}".`;
    if (!Array.isArray(l.parts) || l.parts.length > MAX_PARTS) return `Malformed parts on "${description}".`;
    const parts: CleanLine["parts"] = [];
    for (const p of l.parts) {
      if (!PART_KINDS.includes(p?.kind) || !fin(p.amount)) return `Malformed parts on "${description}".`;
      parts.push({ kind: p.kind, label: cleanText(String(p.label ?? ""), 80), amount: p.amount });
    }
    const f = l.foreign;
    if (f !== null && f !== undefined && (typeof f.currency !== "string" || !fin(f.amount) || !fin(f.rate) || !fin(f.effectiveRate)))
      return `Malformed foreign amount on "${description}".`;
    const untracedRefKey = l.untracedRefKey ?? null;
    if (untracedRefKey !== null && (typeof untracedRefKey !== "string" || !REF_KEY.test(untracedRefKey)))
      return `Malformed reference key on "${description}".`;
    const loanKey = l.loanKey ?? null;
    if (loanKey !== null && (typeof loanKey !== "string" || !LOAN_KEY.test(loanKey))) return `Malformed loan key on "${description}".`;
    const loanLast4 = l.loanLast4 ?? null;
    if (loanLast4 !== null && !/^\d{4}$/.test(String(loanLast4))) return `Malformed loan digits on "${description}".`;
    const instalmentNo = l.instalmentNo ?? null;
    if (instalmentNo !== null && (!Number.isInteger(instalmentNo) || instalmentNo < 1 || instalmentNo > 600))
      return `Invalid instalment number on "${description}".`;
    const occurrence = l.occurrence ?? 1;
    if (!Number.isInteger(occurrence) || occurrence < 1 || occurrence > MAX_LINES) return `Invalid row position on "${description}".`;
    const position = l.position ?? out.length;
    if (!Number.isInteger(position) || position < 0 || position > MAX_POSITION) return `Invalid row order on "${description}".`;
    out.push({
      position, kind: l.kind, date: l.date, description, amount: l.amount, credit: l.credit === true, parts,
      foreign: f ? { currency: cleanText(f.currency, 8), amount: f.amount, rate: f.rate, effectiveRate: f.effectiveRate } : null,
      instalment: typeof l.instalment === "string" ? cleanText(l.instalment, 40) || null : null,
      loanKey, loanLast4, instalmentNo,
      category: cleanText(String(l.category ?? ""), 50), occurrence, untracedRefKey,
    });
  }
  return out;
}

/**
 * Files every row under the statement. A row already on file for the same
 * card spend (any statement of this card) is updated in place and stays
 * where it is; the rest are added. Lines of this statement the file no
 * longer has go, unless they became an expense or were set aside.
 */
export async function saveLines(
  tx: Prisma.TransactionClient,
  ownerEmail: string,
  at: { cardId: string; statementId: number; bank: Bank; last4: string },
  lines: LinePayload[],
): Promise<{
  created: number; updated: number; removed: number; alreadyOnFile: number;
  /** The other statement that holds the most of the matched lines, if any. */
  mostlyUnder: number | null;
}> {
  const clean = cleanLines(lines);
  if (typeof clean === "string") throw new Error(clean);

  const keys = clean.map((l) => importKeyFor(ownerEmail, { bank: at.bank, last4: at.last4 }, { date: l.date, amount: l.amount, item: l.description, occurrence: l.occurrence }));
  const incoming: IncomingLine[] = clean.map((l, index) => ({ index, date: l.date, amount: l.amount, key: keys[index], credit: l.credit }));

  const rows = await tx.statementLine.findMany({
    where: { cardId: at.cardId },
    select: { id: true, date: true, amount: true, importKey: true, statementId: true, expenseId: true, notMineFor: true, credit: true },
  });
  const stored: StoredLine[] = rows.map((r) => ({
    id: r.id, date: r.date.toISOString().slice(0, 10), amount: r.amount, importKey: r.importKey,
    statementId: r.statementId, hasExpense: r.expenseId !== null, notMine: r.notMineFor !== null, credit: r.credit,
  }));
  const plan = matchLines(incoming, stored, at.statementId);

  const data = (l: CleanLine, i: number) => ({
    position: l.position, kind: l.kind, date: day(l.date), description: l.description, amount: l.amount, credit: l.credit,
    parts: l.parts as unknown as Prisma.InputJsonValue,
    foreignInfo: l.foreign ? (l.foreign as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    instalment: l.instalment, loanKey: l.loanKey, loanLast4: l.loanLast4, instalmentNo: l.instalmentNo,
    category: l.category, importKey: keys[i], untracedRefKey: l.untracedRefKey,
  });

  const statementOf = new Map(stored.map((s) => [s.id, s.statementId]));
  let alreadyOnFile = 0;
  // How many matched lines each other statement holds.
  const elsewhere = new Map<number, number>();
  for (const [index, id] of plan.update) {
    // Statement, expense, link and not-mine are left as they are.
    // A row with no foreign amount keeps the one already stored.
    const d = data(clean[index], index);
    await tx.statementLine.update({ where: { id }, data: clean[index].foreign ? d : { ...d, foreignInfo: undefined } });
    const sid = statementOf.get(id)!;
    if (sid !== at.statementId) {
      alreadyOnFile++;
      elsewhere.set(sid, (elsewhere.get(sid) ?? 0) + 1);
    }
  }
  if (plan.create.length > 0) {
    await tx.statementLine.createMany({
      data: plan.create.map((index) => ({ ...data(clean[index], index), statementId: at.statementId, cardId: at.cardId, ownerEmail })),
    });
  }
  if (plan.remove.length > 0) await tx.statementLine.deleteMany({ where: { id: { in: plan.remove } } });

  let mostlyUnder: number | null = null;
  for (const [sid, n] of elsewhere) if (mostlyUnder === null || n > elsewhere.get(mostlyUnder)!) mostlyUnder = sid;
  return { created: plan.create.length, updated: plan.update.size, removed: plan.remove.length, alreadyOnFile, mostlyUnder };
}

/**
 * The owner's lines for one calendar year of their own date, or for one
 * statement, newest first. Keys and the owner stay on the server.
 */
export async function listLedger(ownerEmail: string, by: { year: string } | { statementId: number }): Promise<LedgerLine[]> {
  let where: Prisma.StatementLineWhereInput;
  if ("year" in by) {
    if (typeof by.year !== "string" || !/^\d{4}$/.test(by.year)) return [];
    const y = Number(by.year);
    where = { ownerEmail, date: { gte: new Date(Date.UTC(y, 0, 1)), lt: new Date(Date.UTC(y + 1, 0, 1)) } };
  } else {
    if (!Number.isInteger(by.statementId)) return [];
    where = { ownerEmail, statementId: by.statementId };
  }

  return ledgerRows(ownerEmail, where);
}

/** These lines of the owner, newest first. */
export async function listLinesByIds(ownerEmail: string, ids: number[]): Promise<LedgerLine[]> {
  if (ids.length === 0) return [];
  return ledgerRows(ownerEmail, { ownerEmail, id: { in: ids } });
}

/** Every EMI row of the owner that prints no loan number, across all years, newest first. */
export async function listLooseEmiLines(ownerEmail: string): Promise<LedgerLine[]> {
  return ledgerRows(ownerEmail, { ownerEmail, kind: "emi", loanKey: null });
}

async function ledgerRows(ownerEmail: string, where: Prisma.StatementLineWhereInput): Promise<LedgerLine[]> {
  const [rows, memberships] = await Promise.all([
    prisma.statementLine.findMany({
      where,
      orderBy: [{ date: "desc" }, { id: "desc" }],
      include: {
        statement: { select: { period: true } },
        expense: { select: { id: true, ownerEmail: true, groupId: true, group: { select: { id: true, name: true } } } },
      },
    }),
    prisma.groupMember.findMany({ where: { email: ownerEmail, group: { active: 1 } }, select: { groupId: true } }),
  ]);
  const myGroups = new Set(memberships.map((m) => m.groupId));

  return rows.map((r) => {
    const e = r.expense;
    // The same rule as editing or deleting the expense: your own Personal
    // one, or one in a group you are in now.
    const canEdit = e ? (e.ownerEmail ? e.ownerEmail === ownerEmail : e.groupId !== null && myGroups.has(e.groupId)) : false;
    return {
      id: r.id,
      statementId: r.statementId,
      cardId: r.cardId,
      period: r.statement.period,
      position: r.position,
      kind: r.kind as RowKind,
      date: r.date.toISOString().slice(0, 10),
      description: r.description,
      amount: r.amount,
      credit: r.credit,
      parts: r.parts as unknown as LedgerLine["parts"],
      foreign: (r.foreignInfo ?? null) as ForeignInfo | null,
      instalment: r.instalment,
      loanKey: r.loanKey,
      loanLast4: r.loanLast4,
      instalmentNo: r.instalmentNo,
      category: r.category,
      gstPending: r.untracedRefKey !== null,
      expense: e ? { id: e.id, group: e.ownerEmail ? null : e.group, canEdit } : null,
      linked: r.linked,
      notMineFor: r.notMineFor,
    };
  });
}

/**
 * Each of the owner's statements, by id: how many lines it holds, how many
 * were added, marked Not mine or left. A statement with no lines is absent.
 */
export async function statementCounts(ownerEmail: string): Promise<Map<number, StatementCounts>> {
  const rows = await prisma.statementLine.findMany({
    where: { ownerEmail },
    select: { statementId: true, expenseId: true, notMineFor: true, credit: true, parts: true },
  });
  return countStatementLines(
    rows.map((r) => ({
      statementId: r.statementId,
      hasExpense: r.expenseId !== null,
      notMine: r.notMineFor !== null,
      credit: r.credit,
      hasParts: Array.isArray(r.parts) && r.parts.length > 0,
    })),
  );
}

/**
 * A stored GST line whose instalment is now on record takes the instalment's
 * lineage name and is no longer untraced. Only the owner's lines, and only
 * those that cite one of these reference keys.
 */
export async function renameTracedGstLines(db: Db, ownerEmail: string, refKeys: string[]): Promise<void> {
  if (refKeys.length === 0) return;
  const instalments = await db.emiInstalment.findMany({ where: { ownerEmail, refKey: { in: refKeys } } });
  for (const inst of instalments) {
    await db.statementLine.updateMany({
      where: { ownerEmail, untracedRefKey: inst.refKey },
      data: { description: gstLineageName(inst), untracedRefKey: null },
    });
  }
}
