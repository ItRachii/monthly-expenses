import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { statementsEnabled } from "@/lib/features";
import { cronAuthorized } from "@/lib/cronAuth";
import { notifyOwner } from "@/lib/notifications";
import { dueReminderText, dueToRemind, indiaDate, type DueCandidate } from "@/lib/cardReview";
import { BANK_LABEL } from "@/lib/cards";
import { formatDate } from "@/lib/format";
import type { Bank } from "@/lib/statements/types";

// GET /api/cron/card-due
// Run once a day by Vercel's cron (vercel.json). Reminds each card's owner
// that its latest bill is due, from three days before the due date up to
// and including it, once per statement. Only Vercel's cron can call it: it
// sends CRON_SECRET, and without that secret set nothing runs. The response
// carries a count only, never names, amounts or ids.

export const dynamic = "force-dynamic";

/** YYYY-MM-DD as a UTC-midnight date, as Prisma stores @db.Date. */
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function addDays(iso: string, n: number): string {
  const d = day(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  }
  if (!statementsEnabled()) return NextResponse.json({ sent: 0 });

  const today = indiaDate(new Date());
  // Statements whose bill falls due within the next three days, today included.
  const inWindow = await prisma.cardStatement.findMany({
    where: { dueDate: { gte: day(today), lte: day(addDays(today, 3)) }, totalDue: { gt: 0 } },
    select: {
      id: true,
      cardId: true,
      period: true,
      dueDate: true,
      totalDue: true,
      card: { select: { ownerEmail: true, bank: true, last4: true } },
    },
  });
  if (inWindow.length === 0) return NextResponse.json({ sent: 0 });

  const cardIds = [...new Set(inWindow.map((s) => s.cardId))];
  const owners = [...new Set(inWindow.map((s) => s.card.ownerEmail))];
  const [latest, sentRows, users] = await Promise.all([
    // Each card's newest statement period: an older bill is never reminded about.
    prisma.cardStatement.groupBy({ by: ["cardId"], where: { cardId: { in: cardIds } }, _max: { period: true } }),
    prisma.dueReminder.findMany({ where: { statementId: { in: inWindow.map((s) => s.id) } }, select: { statementId: true } }),
    prisma.appUser.findMany({ where: { email: { in: owners } }, select: { email: true, cardDueReminders: true } }),
  ]);
  const newest = new Map(latest.map((l) => [l.cardId, l._max.period]));
  const remindersOn = new Set(users.filter((u) => u.cardDueReminders).map((u) => u.email));
  const byId = new Map(inWindow.map((s) => [s.id, s]));

  const candidates: DueCandidate[] = inWindow
    .filter((s) => newest.get(s.cardId) === s.period && remindersOn.has(s.card.ownerEmail))
    .map((s) => ({ statementId: s.id, cardId: s.cardId, period: s.period, dueDate: s.dueDate ? formatDate(s.dueDate) : null, totalDue: s.totalDue }));
  const due = dueToRemind(candidates, new Set(sentRows.map((r) => r.statementId)), today);

  let sent = 0;
  for (const d of due) {
    const s = byId.get(d.statementId)!;
    try {
      // Claim the statement and write the in-app reminder together: a second
      // run, or one running at the same time, finds the claim and sends
      // nothing, and a failed write leaves no claim, so the next run retries.
      const push = await prisma.$transaction(async (tx) => {
        const claimed = await tx.dueReminder.createMany({ data: [{ statementId: s.id }], skipDuplicates: true });
        if (claimed.count === 0) return null;
        return notifyOwner(
          {
            recipient: s.card.ownerEmail,
            type: "card_due",
            message: dueReminderText(BANK_LABEL[s.card.bank as Bank] ?? s.card.bank, s.card.last4, s.totalDue!, d.dueDate!),
            target: { kind: "card", cardId: s.cardId, statementId: s.id },
            tag: `card-due-${s.id}`,
          },
          tx,
        );
      });
      if (!push) continue;
      push();
      sent++;
    } catch (e) {
      console.error("[card-due] reminder failed:", e instanceof Error ? e.message : e);
    }
  }
  return NextResponse.json({ sent }, { headers: { "Cache-Control": "no-store" } });
}
