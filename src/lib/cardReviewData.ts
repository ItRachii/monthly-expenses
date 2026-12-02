import { prisma } from "./prisma";
import { listCards } from "./cards";
import { listBudgets } from "./cardBudgets";
import { statementCounts } from "./statementLines";
import { listLoans } from "./loans";
import { getIncomeHistory, getIncomeItems } from "./income";
import { regularForMonth } from "./incomeMath";
import { monthKey, round2 } from "./format";
import {
  budgetFor,
  budgetVerdict,
  emiLoad,
  limitVerdict,
  partsOf,
  rowsKeptFor,
  spentOf,
  type BudgetVerdict,
  type EmiLoad,
  type LimitVerdict,
  type ReviewLine,
  type StatementParts,
} from "./cardReview";

// Everything the card review shows, read fresh on every load so a row
// marked Not mine or a corrected import moves the figures at once.
// Server-side only. The only thing derived from income that leaves here is
// the EMI load's whole percent.

export interface StatementReview {
  statementId: number;
  cardId: string;
  period: string;
  dueDate: string | null;
  totalDue: number | null;
  creditLimit: number | null;
  parts: StatementParts;
  spent: number;
  budget: number | null;
  budgetVerdict: BudgetVerdict;
  limit: LimitVerdict;
  /** False for a statement imported before every row was kept: its Spent is not the whole bill. */
  rowsKept: boolean;
  /** Its EMI rows, credits left out. */
  emiTotal: number;
  /** Where its charges went by category; Not mine and credits left out. */
  categories: { category: string; amount: number }[];
}

export interface CardReview {
  cardId: string;
  /** "HDFC ••7043". */
  label: string;
  /** Newest statement first. */
  statements: StatementReview[];
}

export interface ReviewData {
  cards: CardReview[];
  emi: EmiLoad;
}

export async function loadCardReview(ownerEmail: string): Promise<ReviewData> {
  const [cards, budgets, counts, loans, history, items, rows] = await Promise.all([
    listCards(ownerEmail),
    listBudgets(ownerEmail),
    statementCounts(ownerEmail),
    listLoans(ownerEmail),
    getIncomeHistory(ownerEmail),
    getIncomeItems(ownerEmail),
    prisma.statementLine.findMany({
      where: { ownerEmail },
      select: {
        statementId: true,
        amount: true,
        credit: true,
        kind: true,
        category: true,
        notMineFor: true,
        expense: { select: { ownerEmail: true, category: true } },
      },
    }),
  ]);

  const linesOf = new Map<number, ReviewLine[]>();
  for (const r of rows) {
    const status: ReviewLine["status"] = r.expense
      ? r.expense.ownerEmail
        ? "personal"
        : "group"
      : r.notMineFor !== null
        ? "notMine"
        : "notAdded";
    const line: ReviewLine = {
      statementId: r.statementId,
      amount: r.amount,
      credit: r.credit,
      kind: r.kind,
      status,
      category: r.expense?.category ?? r.category,
    };
    const list = linesOf.get(r.statementId);
    if (list) list.push(line);
    else linesOf.set(r.statementId, [line]);
  }

  const review: CardReview[] = cards.map((c) => ({
    cardId: c.id,
    label: `${c.bank.replace(/ Bank$/, "")} ••${c.last4}`,
    statements: c.statements.map((s) => {
      const lines = linesOf.get(s.id) ?? [];
      const parts = partsOf(lines);
      const spent = spentOf(parts);
      const budget = budgetFor(budgets.get(c.id) ?? [], s.period);
      const rowsKept = rowsKeptFor(counts.get(s.id), (s.domesticTotal ?? 0) + (s.internationalTotal ?? 0) + (s.emiTotal ?? 0));
      const byCategory = new Map<string, number>();
      let emiTotal = 0;
      for (const l of lines) {
        if (l.credit) continue;
        if (l.kind === "emi") emiTotal += l.amount;
        if (l.status === "notMine") continue;
        byCategory.set(l.category, (byCategory.get(l.category) ?? 0) + l.amount);
      }
      return {
        statementId: s.id,
        cardId: c.id,
        period: s.period,
        dueDate: s.dueDate,
        totalDue: s.totalDue,
        creditLimit: s.creditLimit,
        parts,
        spent,
        budget,
        budgetVerdict: rowsKept ? budgetVerdict(spent, budget) : { kind: "none" },
        limit: limitVerdict(s.totalDue, s.creditLimit),
        rowsKept,
        emiTotal: round2(emiTotal),
        categories: [...byCategory].map(([category, amount]) => ({ category, amount: round2(amount) })),
      };
    }),
  }));

  const regular = regularForMonth(history, items, monthKey(new Date()));
  const emi = emiLoad(loans.filter((l) => l.progress.active).map((l) => l.progress.monthly), regular);
  return { cards: review, emi };
}
