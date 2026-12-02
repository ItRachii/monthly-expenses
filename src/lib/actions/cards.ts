"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { statementsEnabled } from "@/lib/features";
import { deleteCard, deleteCardStatement, planCardRemoval, planStatementRemoval, type RemovalPlan } from "@/lib/cards";
import { prisma } from "@/lib/prisma";
import { notifyGroup } from "@/lib/notifications";
import { nameForOthers } from "@/lib/users";
import { formatINR } from "@/lib/format";
import { deleteLoan, renameLoan, setLoanTenure } from "@/lib/loans";
import { cleanText, isValidMonth, parseMoney } from "@/lib/validate";
import { setBudget } from "@/lib/cardBudgets";

type Result = { ok: true } | { ok: false; error: string };

async function requireEmail(): Promise<string | null> {
  if (!statementsEnabled()) return null;
  const session = await auth();
  return session?.user?.email ?? null;
}

/** Sets a card's spending budget from one of its statements on. */
export async function setBudgetAction(cardId: string, fromPeriod: string, amount: string): Promise<Result> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  const value = parseMoney(amount);
  if (value === null || !(value > 0)) return { ok: false, error: "Enter a budget like 40000." };
  if (typeof cardId !== "string" || typeof fromPeriod !== "string" || !isValidMonth(fromPeriod)) {
    return { ok: false, error: "Pick one of this card's statements." };
  }
  const statement = await prisma.cardStatement.findFirst({ where: { cardId, period: fromPeriod, card: { ownerEmail: email } }, select: { id: true } });
  if (!statement) {
    const owned = await prisma.card.findFirst({ where: { id: cardId, ownerEmail: email }, select: { id: true } });
    return { ok: false, error: owned ? "Pick one of this card's statements." : "That card is not yours." };
  }
  if (!(await setBudget(email, cardId, fromPeriod, value))) return { ok: false, error: "That card is not yours." };
  revalidatePath("/statements");
  return { ok: true };
}

export async function deleteLoanAction(loanKey: string): Promise<Result> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  if (typeof loanKey !== "string" || !/^l_[A-Za-z0-9_-]{16,64}$/.test(loanKey)) return { ok: false, error: "Invalid loan." };
  await deleteLoan(email, loanKey);
  // A GST charge traced to the loan is flagged again on its expense.
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function renameLoanAction(loanKey: string, name: string): Promise<Result> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  if (typeof loanKey !== "string" || !/^l_[A-Za-z0-9_-]{16,64}$/.test(loanKey)) return { ok: false, error: "Invalid loan." };
  const clean = cleanText(String(name ?? ""), 40);
  if (!clean) return { ok: false, error: "Enter a name for the loan." };
  if (!(await renameLoan(email, loanKey, clean))) return { ok: false, error: "That loan is no longer on file." };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Sets a loan's length in months, for a loan whose statements do not print it. */
export async function setLoanTenureAction(loanKey: string, months: string): Promise<Result> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  if (typeof loanKey !== "string" || !/^l_[A-Za-z0-9_-]{16,64}$/.test(loanKey)) return { ok: false, error: "Invalid loan." };
  const n = typeof months === "string" && /^\d{1,3}$/.test(months.trim()) ? Number(months.trim()) : NaN;
  if (!(n >= 1 && n <= 600)) return { ok: false, error: "Enter the number of monthly instalments, like 12." };
  if (!(await setLoanTenure(email, loanKey, n))) return { ok: false, error: "That loan is no longer on file." };
  revalidatePath("/statements");
  return { ok: true };
}

export type RemovalPreview = Omit<RemovalPlan, "expenseIds" | "unlinkIds" | "instalmentIds">;
type PreviewResult = { ok: true; preview: RemovalPreview } | { ok: false; error: string };

// Only what the popup shows; row ids stay on the server.
const toPreview = (p: RemovalPlan): RemovalPreview => ({
  label: p.label,
  statements: p.statements,
  personal: p.personal,
  groups: p.groups,
  kept: p.kept,
  unlinked: p.unlinked,
  instalments: p.instalments,
  lines: p.lines,
});

/** What removing a card would delete, for the confirmation popup. */
export async function cardRemovalPreviewAction(id: string): Promise<PreviewResult> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  if (typeof id !== "string") return { ok: false, error: "Invalid card." };
  const plan = await planCardRemoval(email, id);
  return plan ? { ok: true, preview: toPreview(plan) } : { ok: false, error: "Card not found." };
}

/** What removing one statement would delete, for the confirmation popup. */
export async function statementRemovalPreviewAction(id: number): Promise<PreviewResult> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  if (!Number.isInteger(id)) return { ok: false, error: "Invalid statement." };
  const plan = await planStatementRemoval(email, id);
  return plan ? { ok: true, preview: toPreview(plan) } : { ok: false, error: "Statement not found." };
}

/**
 * Tells each group that lost expenses, since its balances change for
 * everyone in it. The message carries a count and total, nothing more.
 */
async function notifyRemoval(email: string, plan: RemovalPlan) {
  if (plan.groups.length === 0) return;
  try {
    const u = await prisma.appUser.findUnique({ where: { email } });
    // Stored and shown to other members: never the raw address.
    const who = await nameForOthers(u, email);
    for (const g of plan.groups) {
      await notifyGroup({
        groupId: g.id,
        actorEmail: email,
        type: "expense_deleted",
        message: `${who} deleted ${g.count} imported expense${g.count === 1 ? "" : "s"} (${formatINR(g.total)})`,
        // A count and total only: a removed card or statement leaves no item names behind.
        target: { kind: "deleted", items: [], count: g.count, total: g.total },
      });
    }
  } catch {
    // Best-effort, as for single deletions.
  }
}

/**
 * Removes a card with its statements, the expenses imported from them
 * (Personal and group) and their history, and its EMI records.
 */
export async function deleteCardAction(id: string): Promise<Result> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  if (typeof id !== "string") return { ok: false, error: "Invalid card." };
  const plan = await deleteCard(email, id);
  if (!plan) return { ok: false, error: "Card not found." };
  await notifyRemoval(email, plan);
  // Personal and group expenses both changed.
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Removes one statement the same way: its expenses, their history, its EMIs. */
export async function deleteCardStatementAction(id: number): Promise<Result> {
  const email = await requireEmail();
  if (!email) return { ok: false, error: "Not signed in." };
  if (!Number.isInteger(id)) return { ok: false, error: "Invalid statement." };
  const plan = await deleteCardStatement(email, id);
  if (!plan) return { ok: false, error: "Statement not found." };
  await notifyRemoval(email, plan);
  revalidatePath("/", "layout");
  return { ok: true };
}
