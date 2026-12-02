// Saves every row of a statement as a statement line. No expenses are made.
import { Prisma } from "@prisma/client";
import { cleanText, isValidAmount, isValidDateISO } from "./validate";
import { importKeyFor } from "./statementDuplicates";
import { matchLines, type IncomingLine, type LinePayload, type StoredLine } from "./statements/ledger";
import type { Bank } from "./statements/types";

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
): Promise<{ created: number; updated: number; removed: number; alreadyOnFile: number }> {
  const clean = cleanLines(lines);
  if (typeof clean === "string") throw new Error(clean);

  const keys = clean.map((l) => importKeyFor(ownerEmail, { bank: at.bank, last4: at.last4 }, { date: l.date, amount: l.amount, item: l.description, occurrence: l.occurrence }));
  const incoming: IncomingLine[] = clean.map((l, index) => ({ index, date: l.date, amount: l.amount, key: keys[index] }));

  const rows = await tx.statementLine.findMany({ where: { cardId: at.cardId }, select: { id: true, date: true, amount: true, importKey: true, statementId: true, expenseId: true, notMineFor: true } });
  const stored: StoredLine[] = rows.map((r) => ({
    id: r.id, date: r.date.toISOString().slice(0, 10), amount: r.amount, importKey: r.importKey,
    statementId: r.statementId, hasExpense: r.expenseId !== null, notMine: r.notMineFor !== null,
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
  for (const [index, id] of plan.update) {
    // Statement, expense, link and not-mine are left as they are.
    // A row with no foreign amount keeps the one already stored.
    const d = data(clean[index], index);
    await tx.statementLine.update({ where: { id }, data: clean[index].foreign ? d : { ...d, foreignInfo: undefined } });
    if (statementOf.get(id) !== at.statementId) alreadyOnFile++;
  }
  for (const index of plan.create) {
    await tx.statementLine.create({ data: { ...data(clean[index], index), statementId: at.statementId, cardId: at.cardId, ownerEmail } });
  }
  if (plan.remove.length > 0) await tx.statementLine.deleteMany({ where: { id: { in: plan.remove } } });

  return { created: plan.create.length, updated: plan.update.size, removed: plan.remove.length, alreadyOnFile };
}
