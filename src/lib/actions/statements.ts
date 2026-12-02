"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canonicalCategoriesFor, createExpense } from "@/lib/expenses";
import { isGroupMember } from "@/lib/groups";
import { notifyGroup } from "@/lib/notifications";
import { nameForOthers } from "@/lib/users";
import { SPLIT_EQUAL } from "@/lib/constants";
import { formatDate, monthLabel } from "@/lib/format";
import { cleanText } from "@/lib/validate";
import { statementsEnabled } from "@/lib/features";
import { fileStatementShell, saveCardStatement, validateSaveInput, type SaveStatementInput } from "@/lib/cards";
import type { Bank } from "@/lib/statements/types";
import { recordPendingGst, saveLineage, upsertLoans, validateLineage } from "@/lib/loans";
import { findImportDuplicates, type DuplicateView } from "@/lib/statementDuplicates";
import type { LineagePayload } from "@/lib/statements/lineage";
import { cleanNotMineName, tenureFromInstalment, validateStatementHeader, type LinePayload, type LoanSummaryPayload } from "@/lib/statements/ledger";
import { deleteExpenseAction } from "@/lib/actions/expenses";
import { cleanLines, renameTracedGstLines, saveLines } from "@/lib/statementLines";

/**
 * Makes one statement row an expense paid by the importer and split
 * equally, filed under its statement, with its untraced GST recorded.
 */
async function expenseFromRow(
  tx: Prisma.TransactionClient,
  email: string,
  at: { ownerEmail: string | null; groupId: string | null; statementId: number | null; period: string | null },
  row: { date: string; item: string; amount: number; category: string; importKey: string | null; untracedRefKey: string | null },
): Promise<number> {
  const { id } = await createExpense({
    date: row.date,
    category: row.category,
    item: row.item,
    amount: row.amount,
    payer: email,
    split: SPLIT_EQUAL,
    shares: null,
    ownerEmail: at.ownerEmail,
    groupId: at.groupId,
    statementId: at.statementId,
    importKey: row.importKey,
  }, tx);
  if (row.untracedRefKey) await recordGst(tx, email, id, row, at.period);
  return id;
}

async function recordGst(
  tx: Prisma.TransactionClient,
  email: string,
  expenseId: number,
  row: { date: string; amount: number; untracedRefKey: string | null },
  period: string | null,
): Promise<void> {
  await recordPendingGst(email, {
    expenseId,
    refKey: row.untracedRefKey!,
    amount: row.amount,
    date: row.date,
    period: period && /^\d{4}-\d{2}$/.test(period) ? period : row.date.slice(0, 7),
  }, tx);
}

/** Tells the group once about the expenses a card statement added. Best-effort. */
async function notifyAddedFromStatement(groupId: string, email: string, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const who = await nameForOthers(await prisma.appUser.findUnique({ where: { email } }), email);
    await notifyGroup({
      groupId,
      actorEmail: email,
      type: "expense_added",
      message: `${who} added ${ids.length} expense${ids.length === 1 ? "" : "s"} from a card statement`,
      target: { kind: "expenses", ids },
    });
  } catch {
    // Notifications are best-effort.
  }
}

/** A refusal found inside a transaction: it rolls everything back and is shown as is. */
class Refusal extends Error {}

/**
 * Saves a whole statement: its summary, every row as a statement line, and
 * its EMI lineage, in one go. No expense is made and nobody is notified.
 * A file already on file under another month is refused, not filed twice.
 */
export async function saveStatementAction(input: {
  card: { bank: Bank; last4: string; product: string | null; period: string };
  summary?: SaveStatementInput;
  lines: LinePayload[];
  lineage?: LineagePayload;
  /** Each loan's figures as the statement's loan summary gave them. */
  loans?: LoanSummaryPayload[];
}): Promise<
  { ok: true; statementId: number; created: number; updated: number; removed: number; alreadyOnFile: number } | { ok: false; error: string }
> {
  if (!statementsEnabled()) return { ok: false, error: "Statement import is not enabled." };
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  const header = input.summary && !validateSaveInput(input.summary) ? input.summary : input.card;
  const bad = validateStatementHeader({ bank: String(header?.bank), last4: String(header?.last4), period: String(header?.period) });
  if (bad) return { ok: false, error: bad };
  if (!Array.isArray(input.lines) || input.lines.length === 0) return { ok: false, error: "This file has no rows to save." };
  const lines = cleanLines(input.lines);
  if (typeof lines === "string") return { ok: false, error: lines };

  // The largest tenure each loan's EMI lines mention.
  const tenures: Record<string, number> = {};
  for (const l of lines) {
    const t = l.kind === "emi" && l.loanKey ? tenureFromInstalment(l.instalment) : null;
    if (t !== null && l.loanKey && t > (tenures[l.loanKey] ?? 0)) tenures[l.loanKey] = t;
  }

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const filed =
          input.summary && !validateSaveInput(input.summary)
            ? await saveCardStatement(email, input.summary, tx)
            : await fileStatementShell(email, {
                bank: input.card.bank,
                last4: input.card.last4,
                product: typeof input.card.product === "string" ? input.card.product : null,
                period: input.card.period,
              }, tx);
        const { mostlyUnder, ...counts } = await saveLines(
          tx,
          email,
          { cardId: filed.cardId, statementId: filed.statementId, bank: header.bank, last4: header.last4 },
          lines,
        );
        // Every row is already on file under another month, and this month
        // is new: it is the same file under another month. Nothing is kept.
        if (filed.created && counts.created === 0 && counts.alreadyOnFile === lines.length && mostlyUnder !== null) {
          const other = await tx.cardStatement.findUnique({ where: { id: mostlyUnder }, select: { period: true } });
          throw new Refusal(other ? `This file is already on file as the ${monthLabel(other.period)} statement.` : "This file is already on file.");
        }
        if (input.lineage && !validateLineage(input.lineage)) {
          await saveLineage(email, filed.cardId, input.lineage, tx);
          await upsertLoans(tx, email, filed.cardId, input.lineage, Array.isArray(input.loans) ? input.loans : [], tenures);
          // Stored GST lines whose instalment is now known take its name.
          await renameTracedGstLines(tx, email, input.lineage.instalments.map((i) => i.refKey).filter((k): k is string => !!k));
        }
        return { statementId: filed.statementId, ...counts };
      },
      { maxWait: 10_000, timeout: 120_000 },
    );
    revalidatePath("/", "layout");
    return { ok: true, ...result };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message };
    console.error("saveStatementAction failed", e);
    return { ok: false, error: "Could not save the statement." };
  }
}

export type Result = { ok: true } | { ok: false; error: string };

/** Most statement lines one sorting call takes. */
const MAX_SORT = 200;
const idsError = `Pick between 1 and ${MAX_SORT} rows.`;

/** The signed-in importer, or the sentence to show instead. */
async function importer(): Promise<{ email: string } | { error: string }> {
  if (!statementsEnabled()) return { error: "Statement import is not enabled." };
  const session = await auth();
  const email = session?.user?.email;
  return email ? { email } : { error: "Not signed in." };
}

/** Distinct whole ids, 1 to MAX_SORT of them. Null when the list is not that. */
function cleanIds(ids: unknown): number[] | null {
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((n) => !Number.isInteger(n))) return null;
  const out = Array.from(new Set(ids as number[]));
  return out.length > MAX_SORT ? null : out;
}

/** A line held back because it may already be an expense on record. */
type Choice = { lineId: number; how: "exact" | "likely"; existing: DuplicateView["existing"] };

/**
 * Makes statement lines expenses in Personal or a group, paid by you and
 * split equally. A line that looks like an expense already on record comes
 * back in `needsChoice` instead. `force` adds it anyway, but only for a
 * likely match: an exact one (made from this very row) is never added again.
 */
export async function addLinesAction(input: {
  lineIds: number[];
  ctx: string;
  categories: Record<number, string>;
  force?: number[];
}): Promise<
  { ok: true; added: number; needsChoice: Choice[] } | { ok: false; error: string }
> {
  const who = await importer();
  if ("error" in who) return { ok: false, error: who.error };
  const { email } = who;
  const ids = cleanIds(input?.lineIds);
  if (!ids) return { ok: false, error: idsError };
  const force = new Set(Array.isArray(input.force) ? input.force.filter((n) => Number.isInteger(n)) : []);
  const chosen: Record<number, unknown> = input.categories && typeof input.categories === "object" ? input.categories : {};

  try {
    let ownerEmail: string | null = null;
    let groupId: string | null = null;
    if (input.ctx === "personal") {
      ownerEmail = email;
    } else {
      if (typeof input.ctx !== "string" || !input.ctx || !(await isGroupMember(input.ctx, email)))
        return { ok: false, error: "You are not a member of this group." };
      groupId = input.ctx;
    }

    const lines = await prisma.statementLine.findMany({
      where: { id: { in: ids }, ownerEmail: email },
      include: { statement: { select: { period: true } }, card: { select: { bank: true, last4: true } } },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
    if (lines.length !== ids.length) return { ok: false, error: "One of these rows is not yours." };
    if (lines.some((l) => l.credit)) return { ok: false, error: "A credit cannot be added as an expense." };
    if (lines.some((l) => l.expenseId !== null)) return { ok: false, error: "One of these rows is already added." };

    // Expenses on record each line may repeat, card by card. One already
    // made from or linked to a line is that line's spend, so it is left out
    // before rows are paired with expenses.
    const byCard = new Map<string, typeof lines>();
    for (const l of lines) byCard.set(l.cardId, [...(byCard.get(l.cardId) ?? []), l]);
    const needsChoice: Choice[] = [];
    for (const batch of byCard.values()) {
      const dups = await findImportDuplicates(
        email,
        { bank: batch[0].card.bank, last4: batch[0].card.last4 },
        batch.map((l) => ({ date: l.date.toISOString().slice(0, 10), amount: l.amount, item: l.description, occurrence: 1, key: l.importKey })),
        { withoutLine: true },
      );
      // An exact match is an expense made from this very row: it can only
      // be linked, so `force` never adds it.
      for (const d of dups) {
        const l = batch[d.index];
        if (d.how === "exact" || !force.has(l.id)) needsChoice.push({ lineId: l.id, how: d.how, existing: d.existing });
      }
    }
    const held = new Set(needsChoice.map((n) => n.lineId));
    const toAdd = lines.filter((l) => !held.has(l.id));
    if (toAdd.length === 0) return { ok: true, added: 0, needsChoice };

    const categories = await canonicalCategoriesFor(
      groupId ? { kind: "group", groupId } : { kind: "personal", email },
      toAdd.map((l) => {
        const c = chosen[l.id];
        return cleanText(typeof c === "string" ? c : l.category, 50);
      }),
    );

    const myGroups = (await prisma.groupMember.findMany({ where: { email }, select: { groupId: true } })).map((m) => m.groupId);
    const { createdIds, lateExact } = await prisma.$transaction(
      async (tx) => {
        const made: number[] = [];
        const late: Choice[] = [];
        for (let i = 0; i < toAdd.length; i++) {
          const l = toAdd[i];
          // Hold the line first (a write that changes nothing). A line
          // another request added in the meantime matches nothing and is skipped.
          const { count } = await tx.statementLine.updateMany({
            where: { id: l.id, ownerEmail: email, credit: false, expenseId: null },
            data: { linked: false },
          });
          if (count === 0) continue;
          // Checked again while the line is held: an expense made from this
          // very row since the check above is never doubled, forced or not.
          // Only expenses with no statement line count: this line is held
          // with no expense, so one with a line belongs to another row.
          if (l.importKey) {
            const twin = await tx.expense.findFirst({
              where: {
                importKey: l.importKey,
                statementLine: null,
                OR: [{ ownerEmail: email, groupId: null }, ...(myGroups.length ? [{ groupId: { in: myGroups } }] : [])],
              },
              select: { id: true, date: true, item: true, amount: true, group: { select: { id: true, name: true } } },
              orderBy: { id: "asc" },
            });
            if (twin) {
              late.push({ lineId: l.id, how: "exact", existing: { id: twin.id, date: formatDate(twin.date), item: twin.item, amount: twin.amount, group: twin.group } });
              continue;
            }
          }
          const id = await expenseFromRow(
            tx,
            email,
            { ownerEmail, groupId, statementId: l.statementId, period: l.statement.period },
            {
              date: l.date.toISOString().slice(0, 10), item: l.description, amount: l.amount, category: categories[i],
              importKey: l.importKey, untracedRefKey: l.untracedRefKey,
            },
          );
          // Adding it clears any Not mine mark.
          await tx.statementLine.update({ where: { id: l.id }, data: { expenseId: id, linked: false, notMineFor: null } });
          made.push(id);
        }
        return { createdIds: made, lateExact: late };
      },
      { maxWait: 10_000, timeout: 120_000 },
    );

    if (groupId) await notifyAddedFromStatement(groupId, email, createdIds);
    revalidatePath("/", "layout");
    return { ok: true, added: createdIds.length, needsChoice: [...needsChoice, ...lateExact] };
  } catch (e) {
    console.error("addLinesAction failed", e);
    return { ok: false, error: "Could not add these rows." };
  }
}

/**
 * Links a statement line to an expense you typed by hand, so the spend is
 * not added twice. On the expense only its statement and import key are
 * set. Nothing else on it changes.
 */
export async function linkLineAction(lineId: number, expenseId: number): Promise<Result> {
  const who = await importer();
  if ("error" in who) return { ok: false, error: who.error };
  const { email } = who;
  if (!Number.isInteger(lineId)) return { ok: false, error: "Row not found." };
  if (!Number.isInteger(expenseId)) return { ok: false, error: "Expense not found." };

  try {
    const line = await prisma.statementLine.findFirst({ where: { id: lineId, ownerEmail: email } });
    if (!line) return { ok: false, error: "Row not found." };
    if (line.credit) return { ok: false, error: "A credit cannot be linked to an expense." };
    if (line.expenseId !== null) return { ok: false, error: "This row is already added." };

    const exp = await prisma.expense.findUnique({
      where: { id: expenseId },
      select: { ownerEmail: true, groupId: true, importKey: true, statementLine: { select: { id: true } } },
    });
    if (!exp) return { ok: false, error: "Expense not found." };
    // Who may link it is who may edit it: your own Personal expense, or one
    // in a group you are in.
    const mayEdit = exp.ownerEmail ? exp.ownerEmail === email : exp.groupId !== null && (await isGroupMember(exp.groupId, email));
    if (!mayEdit) return { ok: false, error: "You cannot change that expense." };
    if (exp.statementLine) return { ok: false, error: "That expense is already linked to another row." };
    // An expense made from another of your rows is that row's spend. Taking
    // its key would let that row be added as a second expense.
    if (exp.importKey) {
      const owner = await prisma.statementLine.findFirst({ where: { ownerEmail: email, importKey: exp.importKey, id: { not: lineId } }, select: { id: true } });
      if (owner) return { ok: false, error: "That expense already belongs to another card row." };
    }

    await prisma.$transaction(async (tx) => {
      const { count } = await tx.statementLine.updateMany({
        where: { id: lineId, ownerEmail: email, credit: false, expenseId: null },
        data: { expenseId, linked: true, notMineFor: null },
      });
      if (count === 0) throw new Refusal("This row is already added.");
      await tx.expense.update({ where: { id: expenseId }, data: { importKey: line.importKey, statementId: line.statementId } });
    });
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message };
    // Another request linked the same expense first.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      return { ok: false, error: "That expense is already linked to another row." };
    console.error("linkLineAction failed", e);
    return { ok: false, error: "Could not link this row." };
  }
}

/**
 * Takes a line back to Not added. A linked line only loses its link. A line
 * added from the statement loses its expense, deleted the way any expense
 * is, so the group is told as for a normal delete.
 */
export async function takeBackLineAction(lineId: number): Promise<Result> {
  const who = await importer();
  if ("error" in who) return { ok: false, error: who.error };
  const { email } = who;
  if (!Number.isInteger(lineId)) return { ok: false, error: "Row not found." };

  try {
    const line = await prisma.statementLine.findFirst({ where: { id: lineId, ownerEmail: email }, select: { expenseId: true, linked: true } });
    if (!line) return { ok: false, error: "Row not found." };
    if (line.expenseId === null) return { ok: false, error: "This row is not added." };

    if (line.linked) {
      const expenseId = line.expenseId;
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.statementLine.updateMany({
          where: { id: lineId, ownerEmail: email, expenseId, linked: true },
          data: { expenseId: null, linked: false },
        });
        if (count === 0) throw new Refusal("This row changed. Reload and try again.");
        // The expense forgets this row too, or the row could never be added:
        // it would always find the expense as its exact twin, and removing
        // the statement must not take it. Nothing else on the expense changes.
        await tx.expense.updateMany({ where: { id: expenseId }, data: { importKey: null, statementId: null } });
      });
      revalidatePath("/", "layout");
      return { ok: true };
    }

    // The delete checks you may still change the expense. The line's link
    // goes with the expense, so it is Not added again.
    const res = await deleteExpenseAction(line.expenseId);
    return res.ok ? { ok: true } : { ok: false, error: res.error ?? "Could not take this row back." };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message };
    console.error("takeBackLineAction failed", e);
    return { ok: false, error: "Could not take this row back." };
  }
}

/** Marks lines as someone else's spend. They are never expenses while marked. */
export async function markNotMineAction(lineIds: number[], name: string): Promise<Result> {
  const who = await importer();
  if ("error" in who) return { ok: false, error: who.error };
  const { email } = who;
  const ids = cleanIds(lineIds);
  if (!ids) return { ok: false, error: idsError };
  const forWhom = cleanNotMineName(typeof name === "string" ? name : "");
  if (!forWhom) return { ok: false, error: "Enter who these are for." };

  try {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.statementLine.updateMany({
        where: { id: { in: ids }, ownerEmail: email, credit: false, expenseId: null },
        data: { notMineFor: forWhom },
      });
      // All or none: a row that is not yours, a credit or one already added stops the lot.
      if (count !== ids.length) throw new Refusal("Only your own rows that are not added can be marked.");
    });
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message };
    console.error("markNotMineAction failed", e);
    return { ok: false, error: "Could not mark these rows." };
  }
}

/** Clears a Not mine mark, so the line is Not added again. */
export async function clearNotMineAction(lineId: number): Promise<Result> {
  const who = await importer();
  if ("error" in who) return { ok: false, error: who.error };
  const { email } = who;
  if (!Number.isInteger(lineId)) return { ok: false, error: "Row not found." };

  try {
    const { count } = await prisma.statementLine.updateMany({ where: { id: lineId, ownerEmail: email }, data: { notMineFor: null } });
    if (count === 0) return { ok: false, error: "Row not found." };
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    console.error("clearNotMineAction failed", e);
    return { ok: false, error: "Could not clear the mark." };
  }
}
