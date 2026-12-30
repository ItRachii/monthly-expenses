import Link from "next/link";
import { requireUser } from "@/lib/session";
import { getPendingInvitesForUser } from "@/lib/groups";
import { PendingInvites } from "@/components/PendingInvites";
import { HomeGroups } from "@/components/HomeGroups";
import {
  getGroupBalancesForUser,
  getPersonalMonthSpend,
} from "@/lib/balances";
import { BalanceHeadline } from "@/components/BalanceSummary";
import { PageHeader } from "@/components/PageHeader";
import { formatINR, monthKey, monthLabel } from "@/lib/format";
import { AddExpenseButton } from "@/components/AddExpense";
import { getGroupSharesByMonth, getIncomeHistory, getIncomeItems } from "@/lib/income";
import { SAVINGS_FLOOR, monthFinance, savingsPercent, totalForMonth } from "@/lib/incomeMath";

// Splitwise-style dashboard: overall position, one card per group with
// per-member balances, a Personal card, and the Add-expense FAB.
export default async function HomePage() {
  const user = await requireUser();
  const thisMonth = monthKey(new Date());
  const [pending, balances, personal, incomeHistory, incomeItems, groupShares] = await Promise.all([
    getPendingInvitesForUser(user.email),
    getGroupBalancesForUser(user.email),
    getPersonalMonthSpend(user.email),
    getIncomeHistory(user.email),
    getIncomeItems(user.email),
    getGroupSharesByMonth(user.email, thisMonth),
  ]);
  const { overall, groups } = balances;
  const month = monthFinance(
    totalForMonth(incomeHistory, incomeItems, thisMonth),
    personal.total,
    groupShares[thisMonth] ?? 0,
  );
  // Savings as a percent of income; the income itself is shown only on the
  // profile page, behind the eye button.
  const savedPct = savingsPercent(month.income, month.spent);
  const incomeSet = incomeHistory.length > 0;

  return (
    <div className="space-y-6 pb-24 md:pb-0">
      <PageHeader title="Home">
        <AddExpenseButton className="btn-primary max-md:hidden">+ Add expense</AddExpenseButton>
      </PageHeader>

      {pending.length > 0 ? <PendingInvites invites={pending} /> : null}

      {/* Where you stand, then what you spent: the two answers this page is for. */}
      <div className="page-grid">
        <section className="card col-span-full min-w-0 lg:col-span-6">
          <BalanceHeadline net={overall} size="hero" />
          <p className="mt-2 text-sm text-muted">
            {groups.length > 0 ? `Across ${groups.length} group${groups.length === 1 ? "" : "s"}` : "Balances from your groups add up here"}
          </p>
        </section>

        <Link
          href="/g/personal"
          className="card col-span-full block min-w-0 transition hover:border-ink/20 hover:bg-ink/5 lg:col-span-6"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm text-muted">Personal spending</h2>
            <span className="shrink-0 text-xs text-muted">{monthLabel(personal.month)}</span>
          </div>
          <div className="figure mt-1 truncate">{formatINR(personal.total)}</div>
          <div className="mt-2 text-sm text-muted">
            {personal.count > 0
              ? `Across ${personal.count} expense${personal.count === 1 ? "" : "s"} this month`
              : "Nothing spent this month yet"}
          </div>
          {/* Extras alone still give a percent, so it shows without a monthly income too. */}
          {savedPct === null && !incomeSet ? null : <div className="mt-1 text-sm text-muted">
            {savedPct === null ? null : (
              savedPct < 0 ? (
                <>
                  Spent <span className="font-medium text-negative">{savedPct <= SAVINGS_FLOOR ? "over 999" : -savedPct}% more</span> than your
                  income this month{month.groups > 0 ? <>, including {formatINR(month.groups)} in groups</> : null}
                </>
              ) : (
                <>
                  Saved <span className="font-medium text-positive">{savedPct}%</span> of your income
                  this month{month.groups > 0 ? <>, after {formatINR(month.groups)} in groups</> : null}
                </>
              )
            )}
          </div>}
          {!incomeSet ? (
            <div className="mt-1 text-sm text-muted">Add your monthly income on your profile to track savings</div>
          ) : null}
        </Link>
      </div>

      <HomeGroups groups={groups} />

      {/* Phones: a floating button, clear of the bottom nav. Desktop has it in the header. */}
      <AddExpenseButton className="btn-primary fixed bottom-20 right-4 z-30 rounded-full px-5 py-3 shadow-lg shadow-black/40 md:hidden">
        + Add expense
      </AddExpenseButton>
    </div>
  );
}
