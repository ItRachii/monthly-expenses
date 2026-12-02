# Card Budget and Load Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each card statement gets a plain verdict on spending against a budget and on credit limit used, EMIs get a load figure against regular income, an Overview tab shows the trend, and a reminder goes out before each due date.

**Architecture:** Only the budget and a sent-reminder log are stored. Every figure is computed on read from `statement_lines`, `card_statements` and `loans` by pure functions in `src/lib/cardReview.ts`. A daily Vercel cron calls a protected route that sends due-date reminders through notifications widened to allow no group.

**Tech Stack:** Next.js App Router, server actions, Prisma, Supabase Postgres, Web Push, Vercel cron, `tsx` test runs.

**Spec:** `docs/superpowers/specs/2026-12-02-card-budget-review-design.md`

## Global Constraints

- Budget per card, carried forward: the budget for a statement period is the latest `card_budgets` row on or before it. The first budget also covers earlier statements.
- **Spent** = sum of the statement's non-credit lines, minus lines marked Not mine. Lines are the ones filed under that statement.
- **Against budget:** under 80% "On track"; 80% to 100% inclusive "Close"; above 100% "Over by ₹X". No budget: the figure alone, with "Set a budget".
- **Limit used** = `total_due / credit_limit`, whole percent. Above 30% "Heavy", above 50% "Very heavy". "n/a" when either figure is missing or the limit is not above 0.
- **EMI load** (per user) = sum of the latest instalment (principal + interest) of every active loan, as a whole percent of the current month's regular income (`regularForMonth`). Above 30% "Heavy". No regular income: the rupee figure only, with a prompt to add income.
- Budget is judged per statement, not per calendar month.
- A verdict is never stale: it is computed on every read.
- Income amounts are never shown or made recoverable. EMI load is a whole percent only, and shown as "over 100%" above 100.
- Reminder text, exactly: `<Bank> ••<last4>: ₹<total due> due on <d Mon>`, for example "HDFC ••7043: ₹52,300 due on 2 Dec".
- Reminders: only the latest statement of each card, with a due date and total due above 0. From three days before the due date up to and including it, never after. Once per statement. Dates are India dates.
- The reminder switch is per account, on by default. Off silences the in-app notification and the push. A user with no push device still gets the in-app one.
- New notification type `card_due`. A notification may have no group and no actor.
- Everything stays behind `statementsEnabled()`. The cron route also returns early when it is off.
- New tables get row level security on with no policies. `owner_email` and `*email` columns hold the user id.
- No task applies SQL or connects to a database. No `.env` here. No lint step. Verify with the named test run, `npx tsc --noEmit`, `npm run build`.
- On-screen wording follows `RULES.md`: short plain sentences, no em-dashes.

## Rulings made while planning

- **The EMI load percent is capped at "over 100%".** Beside the rupee EMI total, a large percent pins income closely. Cost if wrong: one clamp.
- **The stacked bars and the limit line are new small charts in `src/app/(app)/statements/OverviewCharts.tsx`.** `MonthlyTrend` stacks categories and cannot draw a budget line. The donut reuses `CategoryDonut`. Cost: one file.
- **India dates for reminders.** "Today" is the date in Asia/Kolkata. The cron runs at 03:30 UTC, 09:00 in India. Cost: a different hour.
- **A budget is an amount above 0 and cannot be removed**, only changed. The design gives no way to clear one. Cost: a small action later.
- **A statement imported before rows were kept** (its lines are only the ones once added) shows no budget verdict: "Rows not kept for this statement". Its Spent would be wrong. Limit used still shows.
- **The category donut uses the expense's category when the row was added, else the row's own.**
- **A `card_due` notification opens `/statements?tab=overview&card=<card id>`.** Its list line reads "Card statements" where a group name would be. Its push title is "Card statements" and its tag `card-due-<statement id>`.

## Review Focus

- **A card's first budget is set on its latest statement.** Every earlier statement is judged against it too.
- **A row is marked Not mine after import.** Spent and the verdict drop at once, on Overview and on the Spends verdict block.
- **A statement is re-imported with a corrected file.** It keeps its id, so no second reminder is sent.
- **A statement is imported after its due date.** No reminder, ever.
- **The cron route is called without the secret.** It answers 401 and sends nothing.

## File Structure

| File | Responsibility |
|---|---|
| `db/2026_12_card_budget_review.sql` | New tables, the switch, nullable notification group |
| `prisma/schema.prisma` | `CardBudget`, `DueReminder`, `AppUser.cardDueReminders`, optional `Notification.group` |
| `src/lib/cardReview.ts` | Pure measures, verdicts, reminder selection |
| `tests/review/run.ts` | Tests for the above (`npm run test:review`) |
| `src/lib/cardBudgets.ts` | Budget storage |
| `src/lib/cardReviewData.ts` | Loads everything the Overview needs, server only |
| `src/lib/actions/cards.ts` | `setBudgetAction` |
| `src/app/(app)/statements/Overview.tsx` | Overview tab |
| `src/app/(app)/statements/OverviewCharts.tsx` | Stacked bars and limit line |
| `src/app/(app)/statements/StatementVerdict.tsx` | One statement's figures, used in three places |
| `src/lib/notifications.ts`, `src/lib/push.ts`, `src/lib/pushPayload.ts`, `src/app/(app)/notifications/NotificationList.tsx` | Group-less notifications |
| `src/app/api/cron/card-due/route.ts`, `vercel.json` | Daily reminder job |
| `src/lib/actions/profile.ts`, `src/app/(app)/profile/page.tsx` | Reminder switch |

---

### Task 1: Tables and schema

**Files:**
- Create: `db/2026_12_card_budget_review.sql`
- Modify: `prisma/schema.prisma`

**Interfaces:**
- Produces: `prisma.cardBudget` (`id`, `cardId`, `effectivePeriod`, `amount`, `updatedAt`), `prisma.dueReminder` (`id`, `statementId`, `sentAt`), `AppUser.cardDueReminders: boolean`, `Notification.groupId: string | null`, `Notification.actorEmail: string | null`, `Notification.group` optional.

- [ ] **Step 1: Write the SQL**

```sql
-- A card's spending budget from one statement period on. The budget for a
-- period is the latest row on or before it; the first also covers earlier ones.
create table if not exists public.card_budgets (
  id               serial primary key,
  card_id          text not null references public.cards(id) on delete cascade,
  effective_period text not null check (effective_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount           double precision not null check (amount > 0),
  updated_at       timestamptz not null default now(),
  constraint card_budgets_card_period_key unique (card_id, effective_period)
);
alter table public.card_budgets enable row level security;

-- One row per due-date reminder sent, so the daily job never sends twice.
create table if not exists public.due_reminders (
  id           serial primary key,
  statement_id integer not null references public.card_statements(id) on delete cascade,
  sent_at      timestamptz not null default now(),
  constraint due_reminders_statement_key unique (statement_id)
);
alter table public.due_reminders enable row level security;

-- Due-date reminders on or off for the account. On by default.
alter table public.app_users add column if not exists card_due_reminders boolean not null default true;

-- A notification may belong to no group and have no actor (card reminders).
alter table public.notifications alter column group_id drop not null;
alter table public.notifications alter column actor_email drop not null;
```

- [ ] **Step 2: Prisma.** Add `CardBudget` (`@@unique([cardId, effectivePeriod], map: "card_budgets_card_period_key")`, relation to `Card` with `onDelete: Cascade`, `updatedAt @default(now()) @updatedAt @db.Timestamptz(6)`) and `DueReminder` (`statementId @unique(map: "due_reminders_statement_key")`, relation to `CardStatement` with `onDelete: Cascade`, `sentAt @db.Timestamptz(6)`). Add the back-relations on `Card` and `CardStatement`. Add `cardDueReminders Boolean @default(true) @map("card_due_reminders")` to `AppUser`. Make `Notification.groupId String?`, `actorEmail String?`, `group Group?`. Edit by hand; do not run `prisma format`.

- [ ] **Step 3: Verify.** `npx prisma generate`, then `npx tsc --noEmit`. The optional `group` breaks readers in `src/lib/notifications.ts` and `src/lib/push.ts`. Fix those reads minimally so the build passes: `n.group?.name ?? ""`, and `groupId ?? ""` where a string is required. Task 6 replaces these with the real handling.

- [ ] **Step 4: Commit** `Card review: tables and schema`

---

### Task 2: Measures and verdicts

**Files:**
- Create: `src/lib/cardReview.ts`, `tests/review/run.ts`
- Modify: `package.json` (add `"test:review": "tsx tests/review/run.ts"` beside the other test scripts)

**Interfaces:**
- Consumes: `round2` from `src/lib/format`.
- Produces:

```ts
export interface ReviewLine { statementId: number; amount: number; credit: boolean; kind: string; status: "personal" | "group" | "notMine" | "notAdded"; category: string }
export interface StatementParts { personal: number; groups: number; notMine: number; notAdded: number }
export function partsOf(lines: ReviewLine[]): StatementParts;           // non-credit lines only
export function spentOf(parts: StatementParts): number;                 // personal + groups + notAdded
export function budgetFor(budgets: { effectivePeriod: string; amount: number }[], period: string): number | null;
export type BudgetVerdict = { kind: "none" } | { kind: "onTrack"; pct: number } | { kind: "close"; pct: number } | { kind: "over"; by: number; pct: number };
export function budgetVerdict(spent: number, budget: number | null): BudgetVerdict;
export type LimitVerdict = { kind: "na" } | { kind: "ok" | "heavy" | "veryHeavy"; pct: number };
export function limitVerdict(totalDue: number | null, creditLimit: number | null): LimitVerdict;
export type EmiLoad = { monthly: number; pct: number | null; over100: boolean; heavy: boolean };
export function emiLoad(monthlies: number[], regularIncome: number | null): EmiLoad;
export function indiaDate(now: Date): string;                           // YYYY-MM-DD in Asia/Kolkata
export interface DueCandidate { statementId: number; cardId: string; period: string; dueDate: string | null; totalDue: number | null }
export function dueToRemind(statements: DueCandidate[], sent: Set<number>, today: string): DueCandidate[];
export function dueReminderText(bank: string, last4: string, totalDue: number, dueDate: string): string;
```

- [ ] **Step 1: Write the failing tests** in `tests/review/run.ts`, in the style of `tests/money/run.ts` (a `check(name, ok)` helper, a final "all passed" line, `process.exit(1)` on failure).

```ts
const L = (amount: number, status: ReviewLine["status"], credit = false, category = "Food"): ReviewLine => ({ statementId: 1, amount, credit, kind: "domestic", status, category });
const parts = partsOf([L(100, "personal"), L(50, "group"), L(30, "notMine"), L(20, "notAdded"), L(999, "personal", true)]);
check("parts: credits left out", same(parts, { personal: 100, groups: 50, notMine: 30, notAdded: 20 }));
check("spent: Not mine left out", spentOf(parts) === 170);
const b = [{ effectivePeriod: "2026-09", amount: 40000 }, { effectivePeriod: "2026-11", amount: 50000 }];
check("budget: first covers earlier", budgetFor(b, "2026-05") === 40000);
check("budget: carried forward", budgetFor(b, "2026-10") === 40000);
check("budget: from its period", budgetFor(b, "2026-11") === 50000 && budgetFor(b, "2027-02") === 50000);
check("budget: none", budgetFor([], "2026-11") === null);
check("verdict: no budget", budgetVerdict(1000, null).kind === "none");
check("verdict: just under 80", budgetVerdict(31999, 40000).kind === "onTrack");
check("verdict: 80 is close", budgetVerdict(32000, 40000).kind === "close");
check("verdict: 100 is close", budgetVerdict(40000, 40000).kind === "close");
check("verdict: over", same(budgetVerdict(44970, 40000), { kind: "over", by: 4970, pct: 112 }));
check("limit: missing", limitVerdict(null, 150000).kind === "na" && limitVerdict(52300, null).kind === "na" && limitVerdict(52300, 0).kind === "na");
check("limit: 30 is ok", same(limitVerdict(45000, 150000), { kind: "ok", pct: 30 }));
check("limit: above 30 heavy", same(limitVerdict(52300, 150000), { kind: "heavy", pct: 35 }));
check("limit: 50 is heavy", limitVerdict(75000, 150000).kind === "heavy");
check("limit: above 50 very heavy", limitVerdict(76000, 150000).kind === "veryHeavy");
check("limit: negative due is 0", same(limitVerdict(-500, 150000), { kind: "ok", pct: 0 }));
check("emi: with income", same(emiLoad([8000, 3450], 120000), { monthly: 11450, pct: 10, over100: false, heavy: false }));
check("emi: heavy above 30", emiLoad([37000], 120000).heavy === true && emiLoad([36000], 120000).heavy === false);
check("emi: no income", same(emiLoad([11450], null), { monthly: 11450, pct: null, over100: false, heavy: false }));
check("emi: zero income", emiLoad([11450], 0).pct === null);
check("emi: capped", same(emiLoad([150000], 100000), { monthly: 150000, pct: 100, over100: true, heavy: true }));
check("india date: just before midnight UTC", indiaDate(new Date("2026-12-01T18:29:00Z")) === "2026-12-01");
check("india date: after 18:30 UTC", indiaDate(new Date("2026-12-01T18:31:00Z")) === "2026-12-02");
const S = (statementId: number, cardId: string, period: string, dueDate: string | null, totalDue: number | null): DueCandidate => ({ statementId, cardId, period, dueDate, totalDue });
const st = [S(1, "a", "2026-10", "2026-11-02", 9000), S(2, "a", "2026-11", "2026-12-02", 52300), S(3, "b", "2026-11", "2026-12-05", 0), S(4, "c", "2026-11", null, 100)];
check("due: three days before", same(dueToRemind(st, new Set(), "2026-11-29").map((s) => s.statementId), [2]));
check("due: before the window", dueToRemind(st, new Set(), "2026-11-28").length === 0);
check("due: on the day", same(dueToRemind(st, new Set(), "2026-12-02").map((s) => s.statementId), [2]));
check("due: after, never", dueToRemind(st, new Set(), "2026-12-03").length === 0);
check("due: sent once", dueToRemind(st, new Set([2]), "2026-12-01").length === 0);
check("due: only the latest per card", dueToRemind(st, new Set(), "2026-11-01").length === 0);
check("due: zero total and no date left out", dueToRemind(st, new Set(), "2026-12-04").length === 0);
check("due: text", dueReminderText("HDFC Bank", "7043", 52300, "2026-12-02") === "HDFC ••7043: ₹52,300 due on 2 Dec");
check("due: text with paise", dueReminderText("ICICI Bank", "2210", 1234.5, "2027-01-15") === "ICICI ••2210: ₹1,234.50 due on 15 Jan");
```

- [ ] **Step 2: Run** `npm run test:review`. Expected: fails to import.

- [ ] **Step 3: Implement.**
- `pct` values are `Math.round(x * 100)`. Budget bands use the unrounded ratio: `< 0.8` on track, `<= 1` close, else over. `by = round2(spent - budget)`.
- `limitVerdict`: null when either is null or `creditLimit <= 0`; a negative `totalDue` counts as 0. Bands on the unrounded ratio: `> 0.5` very heavy, `> 0.3` heavy.
- `emiLoad`: `monthly = round2(sum)`. `pct` null when income is null or `<= 0`. `over100` when the raw ratio is above 1; then `pct` is 100. `heavy` when the raw ratio is above 0.3.
- `indiaDate`: add 330 minutes to the epoch time and take the UTC date.
- `dueToRemind`: keep only each card's latest period; then require `dueDate`, `totalDue > 0`, not in `sent`, and `dueDate - 3 days <= today <= dueDate` (string compare on YYYY-MM-DD after computing the start date in UTC).
- `dueReminderText`: bank with a trailing " Bank" removed. The amount uses Indian grouping with paise only when it is not a whole rupee amount: `formatINR` always prints paise ("₹52,300.00"), so strip a trailing ".00" from its result. Day without a leading zero, short month from `MONTH_SHORT`.

- [ ] **Step 4: Run** `npm run test:review`. Expected: all PASS.

- [ ] **Step 5: Commit** `Card review: measures and verdicts`

---

### Task 3: Budgets and the review loader

**Files:**
- Create: `src/lib/cardBudgets.ts`, `src/lib/cardReviewData.ts`
- Modify: `src/lib/actions/cards.ts`

**Interfaces:**
- Consumes: Task 1 models; Task 2 functions; `listCards` (`CardView`, `CardStatementView`), `listLoans` (`LoanView.progress.monthly`, `.active`), `statementCounts` (`StatementCounts.partial`), `getIncomeHistory`, `getIncomeItems`, `regularForMonth`, `statusOf` from `src/lib/statements/ledger.ts`, `monthKey`.
- Produces:

```ts
// cardBudgets.ts
export async function listBudgets(ownerEmail: string): Promise<Map<string, { effectivePeriod: string; amount: number }[]>>; // by card id, oldest first
export async function setBudget(ownerEmail: string, cardId: string, fromPeriod: string, amount: number): Promise<boolean>; // false: not the owner's card
// cardReviewData.ts
export interface StatementReview {
  statementId: number; cardId: string; period: string; dueDate: string | null; totalDue: number | null; creditLimit: number | null;
  parts: StatementParts; spent: number; budget: number | null; budgetVerdict: BudgetVerdict; limit: LimitVerdict;
  rowsKept: boolean;                       // false for a statement imported before rows were kept
  emiTotal: number;                        // its non-credit emi lines
  categories: { category: string; amount: number }[]; // Not mine and credits left out
}
export interface CardReview { cardId: string; label: string; statements: StatementReview[] } // newest statement first
export interface ReviewData { cards: CardReview[]; emi: EmiLoad }
export async function loadCardReview(ownerEmail: string): Promise<ReviewData>;
// actions/cards.ts
export async function setBudgetAction(cardId: string, fromPeriod: string, amount: string): Promise<{ ok: boolean; error?: string }>;
```

- [ ] **Step 1: `cardBudgets.ts`.** `setBudget` checks the card belongs to the owner, then upserts on `(cardId, effectivePeriod)`. Like `setMonthlyIncome`, it also deletes that card's rows with a later period, in one transaction: the new amount is what the user wants from then on.

- [ ] **Step 2: `cardReviewData.ts`.** One `Promise.all`: `listCards`, `listBudgets`, `statementCounts`, `listLoans`, `getIncomeHistory`, `getIncomeItems`, and one `prisma.statementLine.findMany({ where: { ownerEmail }, select: { statementId, amount, credit, kind, category, notMineFor, expenseId, expense: { select: { ownerEmail, category } } } })`. Map each line to a `ReviewLine`: status `notMine` when `notMineFor` is set and there is no expense, `personal` when the expense has an owner, `group` when it has none, else `notAdded`; category is the expense's when there is one, else the line's. Build each statement's figures with Task 2's functions. `rowsKept = !(counts.get(id)?.partial ?? false)`; when false, `budgetVerdict` is `{ kind: "none" }`. EMI load: `emiLoad(loans.filter(l => l.progress.active).map(l => l.progress.monthly), regularForMonth(history, items, monthKey(new Date())))`. Card label `"<bank without ' Bank'> ••<last4>"`, as the statements page builds it. No income amount leaves this function: only `EmiLoad`.

- [ ] **Step 3: `setBudgetAction`.** Session check; `parseMoney(amount)` must be above 0 ("Enter a budget like 40000."); `fromPeriod` must be a valid month (`isValidMonth`) and one of the card's statement periods ("Pick one of this card's statements."); `setBudget` false returns "That card is not yours." Then `revalidatePath("/statements")`.

- [ ] **Step 4: Verify** `npx tsc --noEmit`, `npm run test:review`, `npm run build`.

- [ ] **Step 5: Commit** `Card review: budgets and the review loader`

---

### Task 4: Overview tab

**Files:**
- Create: `src/app/(app)/statements/Overview.tsx`, `src/app/(app)/statements/OverviewCharts.tsx`, `src/app/(app)/statements/StatementVerdict.tsx`
- Modify: `src/app/(app)/statements/page.tsx`, `src/app/(app)/statements/StatementTabs.tsx`

**Interfaces:**
- Consumes: `loadCardReview`, `ReviewData`, `CardReview`, `StatementReview`, `setBudgetAction`, `CategoryDonut`, `buildPalette`, `formatINR`, `monthLabel`.
- Produces:

```ts
export function StatementVerdict(props: { review: StatementReview; label: string; onEditBudget?: () => void }): JSX.Element; // figures only, no charts
export function Overview(props: { data: ReviewData; initialCard: string | null; hasIncome: boolean }): JSX.Element;
export function SpendBars(props: { statements: StatementReview[] }): JSX.Element;  // last 6, oldest left
export function LimitLine(props: { statements: StatementReview[] }): JSX.Element;
export function EmiBars(props: { points: { period: string; total: number }[] }): JSX.Element;
export type StatementTab = "overview" | "spends" | "emis" | "cards";
```

- [ ] **Step 1: Tabs.** `overview` is the first tab, labelled "Overview". It is the default when the user has any statement and no `tab` parameter is given; otherwise Spends stays the default. `StatementTabs` takes an `overview` node. Picking the default tab removes `tab` from the address, as today.

- [ ] **Step 2: `StatementVerdict`.** The design's block for one statement:

```
HDFC ••7043 · November statement · due 2 Dec · ₹52,300
  Spent        ₹44,970 of ₹40,000 [edit]     Over by ₹4,970
  Limit used   35% of ₹1,50,000              Heavy
```

- Spent with no budget: the figure and a "Set a budget" button. `rowsKept` false: "Rows not kept for this statement" instead of the Spent line.
- Words: "On track", "Close", "Over by ₹X"; "Heavy", "Very heavy"; "n/a" for a missing limit.
- `[edit]` and "Set a budget" call `onEditBudget`; without it, neither shows.
- Colour: over and very heavy use the negative text class, close and heavy the warning class, the rest muted.

- [ ] **Step 3: `Overview`.** Card chips: "All cards" plus one per card; a chip narrows to one card. One block per card, latest statement first:
- `StatementVerdict` for the latest statement, with the budget editor: an inline amount input and Save, applying from that statement on, through `setBudgetAction`. Errors show in an `alert-error`.
- `SpendBars` and `LimitLine` over the card's last 6 statements.
- Then one EMIs block for the user: "EMIs ₹11,450 a month · 10% of regular income". Without income: the rupee figure and "Add your monthly income to see this against what you earn." with a link to `/profile`. `over100`: "over 100% of regular income". Then `EmiBars`: per statement period, the sum of `emiTotal` across cards, last 6 periods.
- Then "Where it went (latest statement)": `CategoryDonut` over the categories of each card's latest statement (narrowed by the chip). Hold the selected slice in local state.
- No statements: "Import a statement to see your card review." with the import link.

- [ ] **Step 4: Charts.** Plain inline SVG, `viewBox` based so they scale to the card width, readable at 375px, colours from the existing CSS variables used in `Charts.tsx`.
- `SpendBars`: one stacked bar per statement: Personal, Groups, Not added, then Not mine on top drawn muted (lower opacity). A dashed horizontal line at each statement's budget when there is one. Month labels below (`monthShort`). Each bar has a `<title>` with the figures.
- `LimitLine`: a line of limit used per statement, gaps where it is n/a, faint guides at 30% and 50%.
- `EmiBars`: plain bars.
- Each chart has an `aria-label` that states what it shows.

- [ ] **Step 5: Page.** `page.tsx` adds `loadCardReview(user.email)` and `getIncomeHistory` to its `Promise.all` and passes `hasIncome = history.length > 0` and `cardId` as `initialCard`. No income amount is passed to the client.

- [ ] **Step 6: Verify** `npx tsc --noEmit`, `npm run build`.

- [ ] **Step 7: Commit** `Card statements: Overview tab`

---

### Task 5: Verdict after import and on Cards & statements

**Files:**
- Modify: `src/app/(app)/statements/page.tsx`, `src/app/(app)/statements/Spends.tsx`, `src/app/(app)/statements/CardsAndStatements.tsx`

**Interfaces:**
- Consumes: `StatementVerdict`, `ReviewData` from Task 4's page load.
- Produces: `Spends` takes `review: { review: StatementReview; label: string } | null`; `CardsAndStatements` takes `verdicts: Record<number, string>` (statement id to its words).

- [ ] **Step 1: Spends.** When the page is opened with `statement=<id>`, the page finds that statement's `StatementReview` and passes it. `Spends` shows `StatementVerdict` (no `onEditBudget`) above its list. It reflects saved lines, so a Not mine mark changes it after the page refreshes.

- [ ] **Step 2: Cards & statements.** Each statement's summary line gains its words, joined with " · ": for example "Over by ₹4,970 · Heavy". Built on the server from the same `StatementReview`: budget words only when a budget applies and rows were kept; limit words only when not n/a.

- [ ] **Step 3: Verify** `npx tsc --noEmit`, `npm run build`.

- [ ] **Step 4: Commit** `Card statements: verdict after import and on each statement`

---

### Task 6: Notifications without a group

**Files:**
- Modify: `src/lib/notifications.ts`, `src/lib/push.ts`, `src/lib/pushPayload.ts`, `src/app/(app)/notifications/NotificationList.tsx`, `tests/push/run.ts`

**Interfaces:**
- Produces:

```ts
// notifications.ts
export type NotificationType = /* existing */ | "card_due";
export type NotificationTarget = /* existing */ | { kind: "card"; cardId: string; statementId: number };
export interface NotificationDTO { id: number; groupId: string | null; groupName: string; /* rest unchanged */ }
export function notificationHref(n: { id: number; groupId: string | null; target: NotificationTarget | null }): string;
export async function notifyOwner(params: { recipient: string; type: "card_due"; message: string; target: NotificationTarget; tag: string }): Promise<void>;
// push.ts
export async function pushToUsers(params: { groupId: string | null; title?: string; tag?: string; message: string; recipients: { userId: string; url: string }[] }): Promise<void>;
// pushPayload.ts
export function buildPushPayload(p: { groupId: string | null; groupName: string; message: string; url: string; unread: number; tag?: string }): PushPayload;
```

- [ ] **Step 1: Tests** in `tests/push/run.ts`: a payload with `groupId: null`, `groupName: "Card statements"` and `tag: "card-due-5"` has title "Card statements" and tag "card-due-5"; an existing group payload is unchanged. In a new check block, `notificationHref({ id: 9, groupId: null, target: { kind: "card", cardId: "c1", statementId: 5 } }) === "/statements?tab=overview&card=c1"`, and `parseTarget` reads a stored card target back. If `notifications.ts` cannot be imported by the test runner (it imports Prisma), move `parseTarget` and `notificationHref` into a new pure file `src/lib/notificationTargets.ts`, re-exported from `notifications.ts`, and test that.

- [ ] **Step 2: Run** `npm run test:push`. Expected: the new checks fail.

- [ ] **Step 3: Implement.**
- `parseTarget` accepts `{ kind: "card", cardId: string, statementId: integer }`.
- `notificationHref`: a `card` target goes to `/statements?tab=overview&card=<encoded id>`. A null group with no target goes to `/notifications`.
- `getNotifications`: `groupName` is the group's name, or "Card statements" when there is no group.
- `notifyOwner` creates one notification with no group and no actor, then pushes it after the response like `notifyGroup`, with title "Card statements" and the given tag.
- `pushToUsers`: with no group, use `title` (default "Card statements") and `tag`; skip the group lookup.
- `buildPushPayload`: `tag` given wins; else `group-<id>`.
- `NotificationList`: works with a null `groupId`; read every place it uses `groupId` or `groupName`.
- Search the whole repo for other readers of `notification.groupId`, `.group.`, `actorEmail` and fix each. Remove Task 1's stopgaps.

- [ ] **Step 4: Run** `npm run test:push`, `npx tsc --noEmit`, `npm run build`.

- [ ] **Step 5: Commit** `Notifications: allow card reminders with no group`

---

### Task 7: Daily due-date reminder and the switch

**Files:**
- Create: `src/app/api/cron/card-due/route.ts`
- Modify: `vercel.json`, `src/lib/actions/profile.ts`, `src/app/(app)/profile/page.tsx`, `.env.example`, `docs/statements/README.md`

**Interfaces:**
- Consumes: `dueToRemind`, `dueReminderText`, `indiaDate`, `notifyOwner`, `statementsEnabled`, Task 1 models.
- Produces: `GET /api/cron/card-due`; `setDueRemindersAction(on: boolean): Promise<{ ok: boolean }>`; a `DueRemindersToggle` client component in the profile folder.

- [ ] **Step 1: Route.**
- `export const dynamic = "force-dynamic"`.
- Unless `process.env.CRON_SECRET` is set and the request's `Authorization` header equals `Bearer <CRON_SECRET>`: 401, nothing read. Compare with `crypto.timingSafeEqual` on equal-length buffers.
- `statementsEnabled()` false: `{ sent: 0 }`.
- Load every statement with a due date in the window `[today - 0, today + 3]` and total due above 0, with its card (`ownerEmail`, `bank`, `last4`) and the latest period per card; load the `due_reminders` statement ids among them; load owners' `cardDueReminders`.
- For each statement `dueToRemind` keeps whose owner has reminders on: insert the `due_reminders` row first (`createMany` with `skipDuplicates`, or catch the unique violation), and only when the insert took send `notifyOwner` with `dueReminderText` and target `{ kind: "card", cardId, statementId }`, tag `card-due-<statementId>`. One failure is logged and does not stop the rest.
- Respond `{ sent: n }`. Never return names, amounts or ids.

- [ ] **Step 2: Cron.** `vercel.json` keeps `regions` and adds `"crons": [{ "path": "/api/cron/card-due", "schedule": "30 3 * * *" }]`.

- [ ] **Step 3: Switch.** `setDueRemindersAction` updates `app_users.card_due_reminders` for the signed-in user. Profile shows, beside the push toggle and only when `statementsEnabled()`, a card titled "Card due reminders" with the line "A reminder three days before a card bill is due." and an on/off switch styled like `PushToggle`.

- [ ] **Step 4: Docs.** In `docs/statements/README.md`, a short section: the daily job, the `CRON_SECRET` environment variable the owner must set in Vercel, and what a reminder contains. Add `CRON_SECRET=` with a one-line comment to `.env.example`.

- [ ] **Step 5: Verify** `npm run test:review`, `npm run test:push`, `npx tsc --noEmit`, `npm run build`.

- [ ] **Step 6: Commit** `Card due reminders: daily job and profile switch`

---

## After the last task

- `db/2026_12_card_budget_review.sql` must be applied before deploy. That is the owner's call.
- The owner must set `CRON_SECRET` in Vercel. Without it the route answers 401 and no reminder is sent.
- Nothing here is checked in a browser or against Postgres. Say so in the hand-over.
