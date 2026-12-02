import type { Prisma } from "@prisma/client";
import { prisma, type Db } from "./prisma";
import { formatDate, monthLabel } from "./format";
import { returnGstToPending } from "./loans";
import type { Bank, StatementSummary } from "./statements/types";

// Credit cards and their statement summaries. Filed under the user's own
// account (owner is the user id), never under a group. A card is known by
// its bank and last four digits only.

export const BANK_LABEL: Record<Bank, string> = {
  hdfc: "HDFC Bank",
  icici: "ICICI Bank",
  unknown: "Card",
};

export interface CardStatementView {
  id: number;
  period: string;
  statementDate: string | null;
  dueDate: string | null;
  previousDues: number | null;
  paymentsCredits: number | null;
  purchases: number | null;
  financeCharges: number | null;
  totalDue: number | null;
  minimumDue: number | null;
  creditLimit: number | null;
  availableCredit: number | null;
  availableCash: number | null;
  domesticTotal: number | null;
  internationalTotal: number | null;
  emiTotal: number | null;
  /** True when the statement carried no summary box (ICICI's CSV export). */
  figuresMissing: boolean;
}

export interface CardView {
  id: string;
  bank: string;
  last4: string;
  product: string | null;
  statements: CardStatementView[];
}

export interface SaveStatementInput {
  bank: Bank;
  last4: string;
  product: string | null;
  period: string;
  summary: StatementSummary;
  totals: { domestic: number; international: number; emi: number };
}

const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : null);
const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : null);

export function validateSaveInput(input: SaveStatementInput): string | null {
  if (!/^\d{4}$/.test(input.last4)) return "Card digits must be four numbers.";
  if (!/^\d{4}-\d{2}$/.test(input.period)) return "Statement month is missing.";
  if (!(input.bank in BANK_LABEL)) return "Unknown bank.";
  return null;
}

export async function listCards(ownerEmail: string): Promise<CardView[]> {
  const cards = await prisma.card.findMany({
    where: { ownerEmail },
    orderBy: [{ bank: "asc" }, { last4: "asc" }],
    include: {
      statements: {
        orderBy: { period: "desc" },
      },
    },
  });
  return cards.map((c) => ({
    id: c.id,
    bank: BANK_LABEL[c.bank as Bank] ?? c.bank,
    last4: c.last4,
    product: c.product,
    statements: c.statements.map((s) => ({
      id: s.id,
      period: s.period,
      statementDate: s.statementDate ? formatDate(s.statementDate) : null,
      dueDate: s.dueDate ? formatDate(s.dueDate) : null,
      previousDues: s.previousDues,
      paymentsCredits: s.paymentsCredits,
      purchases: s.purchases,
      financeCharges: s.financeCharges,
      totalDue: s.totalDue,
      minimumDue: s.minimumDue,
      creditLimit: s.creditLimit,
      availableCredit: s.availableCredit,
      availableCash: s.availableCash,
      domesticTotal: s.domesticTotal,
      internationalTotal: s.internationalTotal,
      emiTotal: s.emiTotal,
      figuresMissing: s.totalDue === null && s.purchases === null && s.creditLimit === null && s.dueDate === null,
    })),
  }));
}

/**
 * The card and statement an import belongs to, created without figures
 * when the file had no summary box (ICICI's CSV), so its expenses still
 * have a statement to sit under. A later summary save fills the figures in.
 * `created` says whether the statement was new.
 */
export async function fileStatementShell(
  ownerEmail: string,
  input: { bank: Bank; last4: string; product: string | null; period: string },
  db: Db = prisma,
): Promise<{ cardId: string; statementId: number; created: boolean }> {
  const product = input.product ? input.product.slice(0, 40) : null;
  const card = await db.card.upsert({
    where: { ownerEmail_bank_last4: { ownerEmail, bank: input.bank, last4: input.last4 } },
    create: { ownerEmail, bank: input.bank, last4: input.last4, product },
    update: product ? { product } : {},
  });
  const before = await statementExists(db, card.id, input.period);
  const statement = await db.cardStatement.upsert({
    where: { cardId_period: { cardId: card.id, period: input.period } },
    create: { cardId: card.id, period: input.period },
    update: {},
    select: { id: true },
  });
  return { cardId: card.id, statementId: statement.id, created: !before };
}

async function statementExists(db: Db, cardId: string, period: string): Promise<boolean> {
  return (await db.cardStatement.findUnique({ where: { cardId_period: { cardId, period } }, select: { id: true } })) !== null;
}

/** Files one statement's summary under its card, replacing the same month. `created` says whether it was new. */
export async function saveCardStatement(
  ownerEmail: string,
  input: SaveStatementInput,
  db: Db = prisma,
): Promise<{ cardId: string; statementId: number; created: boolean }> {
  const product = input.product ? input.product.slice(0, 40) : null;
  const card = await db.card.upsert({
    where: { ownerEmail_bank_last4: { ownerEmail, bank: input.bank, last4: input.last4 } },
    create: { ownerEmail, bank: input.bank, last4: input.last4, product },
    update: product ? { product } : {},
  });
  const s = input.summary;
  const data = {
    statementDate: isoDate(s.statementDate),
    dueDate: isoDate(s.dueDate),
    previousDues: num(s.previousDues),
    paymentsCredits: num(s.paymentsCredits),
    purchases: num(s.purchases),
    financeCharges: num(s.financeCharges),
    totalDue: num(s.totalDue),
    minimumDue: num(s.minimumDue),
    creditLimit: num(s.creditLimit),
    availableCredit: num(s.availableCredit),
    availableCash: num(s.availableCash),
    domesticTotal: num(input.totals.domestic),
    internationalTotal: num(input.totals.international),
    emiTotal: num(input.totals.emi),
    importedAt: new Date(),
  };
  const before = await statementExists(db, card.id, input.period);
  const statement = await db.cardStatement.upsert({
    where: { cardId_period: { cardId: card.id, period: input.period } },
    create: { cardId: card.id, period: input.period, ...data },
    update: data,
    select: { id: true },
  });
  return { cardId: card.id, statementId: statement.id, created: !before };
}

/**
 * Everything removing a card or a statement takes with it: the expenses
 * imported from it (Personal ones, and group ones in groups the owner is
 * still in), their change history, the EMI instalments it billed, and the
 * statement rows. Group expenses in a group the owner has left are not
 * theirs to delete; they stay, unlinked. An expense typed by hand and
 * linked to a row is never deleted either: it stays, unlinked. The
 * statement lines go with their statements (ON DELETE CASCADE), a kept
 * expense's line too.
 */
export interface RemovalPlan {
  /** What is being removed, for the popup title. */
  label: string;
  statements: number;
  personal: { count: number; total: number };
  groups: { id: string; name: string; count: number; total: number }[];
  /** Group expenses in groups the owner has left, which are kept. */
  kept: number;
  /** Hand-entered expenses linked to a row, which are kept and unlinked. */
  unlinked: number;
  instalments: number;
  /** Statement lines filed under the statements that go. */
  lines: number;
  expenseIds: number[];
  unlinkIds: number[];
  instalmentIds: number[];
}

type Linked = Pick<RemovalPlan, "personal" | "groups" | "kept" | "unlinked" | "expenseIds" | "unlinkIds">;

async function linkedExpenses(ownerEmail: string, statementIds: number[]): Promise<Linked> {
  const rows = await prisma.expense.findMany({
    where: { statementId: { in: statementIds } },
    select: { id: true, ownerEmail: true, groupId: true, amount: true, group: { select: { name: true } }, statementLine: { select: { linked: true } } },
  });
  const groupIds = Array.from(new Set(rows.flatMap((e) => (e.groupId && !e.ownerEmail ? [e.groupId] : []))));
  const memberOf = new Set(
    (await prisma.groupMember.findMany({ where: { groupId: { in: groupIds }, email: ownerEmail }, select: { groupId: true } })).map((m) => m.groupId),
  );
  const out: Linked = { personal: { count: 0, total: 0 }, groups: [], kept: 0, unlinked: 0, expenseIds: [], unlinkIds: [] };
  const byGroup = new Map<string, RemovalPlan["groups"][number]>();
  for (const e of rows) {
    if (e.statementLine?.linked) {
      // Typed by hand, only linked to a row: it stays.
      out.unlinked++;
      out.unlinkIds.push(e.id);
      continue;
    }
    if (e.ownerEmail === ownerEmail && !e.groupId) {
      out.personal.count++;
      out.personal.total += e.amount;
    } else if (e.groupId && !e.ownerEmail && memberOf.has(e.groupId)) {
      const g = byGroup.get(e.groupId) ?? { id: e.groupId, name: e.group?.name ?? "Group", count: 0, total: 0 };
      g.count++;
      g.total += e.amount;
      byGroup.set(e.groupId, g);
    } else {
      out.kept++;
      continue;
    }
    out.expenseIds.push(e.id);
  }
  out.groups = Array.from(byGroup.values()).sort((x, y) => x.name.localeCompare(y.name));
  return out;
}

const cardLabel = (c: { bank: string; last4: string }) => `${BANK_LABEL[c.bank as Bank] ?? c.bank} •••• ${c.last4}`;

export async function planCardRemoval(ownerEmail: string, id: string): Promise<RemovalPlan | null> {
  const card = await prisma.card.findFirst({
    where: { id, ownerEmail },
    select: { bank: true, last4: true, statements: { select: { id: true } }, instalments: { select: { id: true } } },
  });
  if (!card) return null;
  const statementIds = card.statements.map((s) => s.id);
  const [linked, lines] = await Promise.all([
    linkedExpenses(ownerEmail, statementIds),
    prisma.statementLine.count({ where: { statementId: { in: statementIds } } }),
  ]);
  return {
    label: cardLabel(card),
    statements: card.statements.length,
    lines,
    instalments: card.instalments.length,
    instalmentIds: card.instalments.map((i) => i.id),
    ...linked,
  };
}

/** A statement's plan: its expenses, and the EMI instalments it billed. */
export async function planStatementRemoval(ownerEmail: string, id: number): Promise<(RemovalPlan & { cardId: string; period: string }) | null> {
  const s = await prisma.cardStatement.findFirst({
    where: { id, card: { ownerEmail } },
    select: { period: true, cardId: true, card: { select: { bank: true, last4: true } } },
  });
  if (!s) return null;
  const instalments = await prisma.emiInstalment.findMany({ where: { ownerEmail, cardId: s.cardId, period: s.period }, select: { id: true } });
  const [linked, lines] = await Promise.all([
    linkedExpenses(ownerEmail, [id]),
    prisma.statementLine.count({ where: { statementId: id } }),
  ]);
  return {
    label: `the ${monthLabel(s.period)} statement of ${cardLabel(s.card)}`,
    statements: 1,
    lines,
    instalments: instalments.length,
    instalmentIds: instalments.map((i) => i.id),
    cardId: s.cardId,
    period: s.period,
    ...linked,
  };
}

/**
 * The writes both removals share, for one transaction: hand-entered
 * expenses that were linked forget the statement; the imported expenses and
 * their change history go; a GST charge that had been traced to a removed
 * instalment goes back to pending, so importing that statement again
 * traces it again.
 */
async function removalWrites(tx: Prisma.TransactionClient, ownerEmail: string, plan: RemovalPlan) {
  if (plan.unlinkIds.length > 0) {
    await tx.expense.updateMany({ where: { id: { in: plan.unlinkIds } }, data: { statementId: null, importKey: null } });
  }
  await tx.expense.deleteMany({ where: { id: { in: plan.expenseIds } } });
  // After the delete: the audit trigger has just logged it too.
  await tx.$executeRaw`delete from expense_changes where expense_id = any(${plan.expenseIds}::int[])`;
  // Notifications that pointed only at these expenses ("X added 12
  // expenses from a card statement") go too.
  await tx.$executeRaw`delete from notifications
      where target->>'kind' = 'expenses' and jsonb_array_length(target->'ids') > 0
        and (select array_agg(x::int) from jsonb_array_elements_text(target->'ids') x) <@ ${plan.expenseIds}::int[]`;
  // GST charges traced to the instalments that go, and kept (imported from
  // another statement), go back to pending.
  await returnGstToPending(tx, ownerEmail, plan.instalmentIds);
  await tx.emiInstalment.deleteMany({ where: { id: { in: plan.instalmentIds } } });
}

/** Removes the card and everything in its plan, in one transaction. */
export async function deleteCard(ownerEmail: string, id: string): Promise<RemovalPlan | null> {
  const plan = await planCardRemoval(ownerEmail, id);
  if (!plan) return null;
  await prisma.$transaction(async (tx) => {
    await removalWrites(tx, ownerEmail, plan);
    // Its statements and their lines go with it (ON DELETE CASCADE).
    await tx.card.deleteMany({ where: { id, ownerEmail } });
  });
  return plan;
}

/** Removes one statement and everything in its plan, in one transaction. */
export async function deleteCardStatement(ownerEmail: string, id: number): Promise<RemovalPlan | null> {
  const plan = await planStatementRemoval(ownerEmail, id);
  if (!plan) return null;
  await prisma.$transaction(async (tx) => {
    await removalWrites(tx, ownerEmail, plan);
    // GST this statement billed on an earlier month's instalment goes too.
    await tx.emiInstalment.updateMany({
      where: { ownerEmail, cardId: plan.cardId, gstPeriod: plan.period },
      data: { gst: null, gstPeriod: null },
    });
    // Its lines go with it (ON DELETE CASCADE).
    await tx.cardStatement.deleteMany({ where: { id, card: { ownerEmail } } });
  });
  return plan;
}
