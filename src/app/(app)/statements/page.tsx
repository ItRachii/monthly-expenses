import { notFound } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { statementsEnabled } from "@/lib/features";
import { prisma } from "@/lib/prisma";
import { listLedger, listLooseEmiLines, statementCounts } from "@/lib/statementLines";
import { listCards } from "@/lib/cards";
import { getUserGroups } from "@/lib/groups";
import { listLoans, pendingGstReason } from "@/lib/loans";
import { monthLabel } from "@/lib/format";
import { StatementTabs, type StatementTab } from "./StatementTabs";
import { Spends, type SpendsStatus } from "./Spends";
import { Emis } from "./Emis";
import { CardsAndStatements } from "./CardsAndStatements";

const TABS: StatementTab[] = ["spends", "emis", "cards"];
const STATUSES: SpendsStatus[] = ["all", "personal", "notMine", "notAdded"];

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const positiveInt = (v: string | undefined) => (v && /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : null);
/** "HDFC Bank" to "HDFC", for short labels. */
const shortBank = (bank: string) => bank.replace(/ Bank$/, "");

// Card statements home: Spends, EMIs, and Cards & statements. Behind a
// feature flag (see src/lib/features.ts). A fresh import lands here on
// Spends, showing that statement's rows.
export default async function StatementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!statementsEnabled()) notFound();
  const user = await requireUser();
  const sp = await searchParams;

  // Every tab's data, each loaded once: the tabs switch in the browser.
  const [cards, groups, loans, span, counts, looseEmis] = await Promise.all([
    listCards(user.email),
    getUserGroups(user.email),
    listLoans(user.email),
    prisma.statementLine.aggregate({ where: { ownerEmail: user.email }, _min: { date: true }, _max: { date: true } }),
    statementCounts(user.email),
    // EMI rows with no loan, for the EMIs tab.
    listLooseEmiLines(user.email),
  ]);

  // Every statement on file, by id, as a short label.
  const statementLabels: Record<number, string> = {};
  for (const c of cards) for (const s of c.statements) statementLabels[s.id] = `${shortBank(c.bank)} ••${c.last4}, ${monthLabel(s.period)}`;

  // Years from the oldest line to the newest; the current year is always there.
  const thisYear = new Date().getUTCFullYear();
  const newest = span._max.date?.getUTCFullYear() ?? null;
  const oldest = span._min.date?.getUTCFullYear() ?? null;
  const yearSet = new Set<number>([thisYear]);
  if (newest !== null && oldest !== null) for (let y = oldest; y <= newest; y++) yearSet.add(y);
  // The current year, or the newest line's year when this year has none yet.
  const defaultYear = newest !== null && newest < thisYear ? newest : thisYear;

  const tabParam = one(sp.tab);
  const tab: StatementTab = TABS.includes(tabParam as StatementTab) ? (tabParam as StatementTab) : "spends";
  const yearParam = one(sp.year);
  const year = yearParam && /^\d{4}$/.test(yearParam) && Number(yearParam) >= 2000 && Number(yearParam) <= 2100 ? Number(yearParam) : defaultYear;
  yearSet.add(year);
  const statementParam = positiveInt(one(sp.statement));
  const statement = statementParam !== null && statementLabels[statementParam] ? statementParam : null;
  const statusParam = one(sp.status);
  const status: SpendsStatus = STATUSES.includes(statusParam as SpendsStatus) ? (statusParam as SpendsStatus) : "all";
  const cardParam = one(sp.card);
  const cardId = cardParam && cards.some((c) => c.id === cardParam) ? cardParam : null;
  const already = positiveInt(one(sp.already));

  const lines = await listLedger(user.email, statement !== null ? { statementId: statement } : { year: String(year) });

  const loanNames: Record<string, string> = {};
  for (const l of loans) loanNames[l.loanKey] = l.name;
  const gstReasons: Record<number, string> = {};
  for (const l of lines) if (l.gstPending) gstReasons[l.id] = pendingGstReason({ amount: l.amount, date: new Date(`${l.date}T00:00:00.000Z`) });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1>Card statements</h1>
        <Link href="/statements/import" className="btn-primary">
          Import statement
        </Link>
      </div>
      <StatementTabs
        initial={tab}
        spends={
          <Spends
            // A new set of params is a new view: filters start from them again.
            key={`${statement ?? ""}|${year}|${status}|${cardId ?? ""}`}
            lines={lines}
            cards={cards.map((c) => ({ id: c.id, label: `${shortBank(c.bank)} ••${c.last4}` }))}
            groups={groups.map((g) => ({ id: g.id, name: g.name }))}
            loanNames={loanNames}
            gstReasons={gstReasons}
            statementLabels={statementLabels}
            year={String(year)}
            years={[...yearSet].sort((a, b) => b - a).map(String)}
            statement={statement}
            initialStatus={status}
            initialCard={cardId}
            already={already}
            hasStatements={Object.keys(statementLabels).length > 0}
          />
        }
        emis={<Emis loans={loans} looseLines={looseEmis} />}
        cards={<CardsAndStatements cards={cards} counts={Object.fromEntries(counts)} />}
      />
    </div>
  );
}
