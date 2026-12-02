import { prisma } from "./prisma";

// Spending budgets per card. A budget applies from a statement period on;
// setting one replaces any set for later periods, since the new amount is
// what the owner wants from then on. Server-side only.

/** Each of the owner's cards' budgets, oldest first, by card id. */
export async function listBudgets(ownerEmail: string): Promise<Map<string, { effectivePeriod: string; amount: number }[]>> {
  const rows = await prisma.cardBudget.findMany({
    where: { card: { ownerEmail } },
    orderBy: { effectivePeriod: "asc" },
    select: { cardId: true, effectivePeriod: true, amount: true },
  });
  const out = new Map<string, { effectivePeriod: string; amount: number }[]>();
  for (const r of rows) out.set(r.cardId, [...(out.get(r.cardId) ?? []), { effectivePeriod: r.effectivePeriod, amount: r.amount }]);
  return out;
}

/** Sets a card's budget from `fromPeriod` on. False when the card is not the owner's. */
export async function setBudget(ownerEmail: string, cardId: string, fromPeriod: string, amount: number): Promise<boolean> {
  const card = await prisma.card.findFirst({ where: { id: cardId, ownerEmail }, select: { id: true } });
  if (!card) return false;
  await prisma.$transaction([
    prisma.cardBudget.deleteMany({ where: { cardId, effectivePeriod: { gt: fromPeriod } } }),
    prisma.cardBudget.upsert({
      where: { cardId_effectivePeriod: { cardId, effectivePeriod: fromPeriod } },
      create: { cardId, effectivePeriod: fromPeriod, amount },
      update: { amount },
    }),
  ]);
  return true;
}
