# Card budget and load review: design

Date: 2026-12-02. Status: awaiting approval. Third of three; needs
`2026-12-02-card-spends-ledger-design.md` (statement lines, Not mine,
loans) and `2026-12-02-income-by-month-design.md` (regular income).

## Intent

The owner wants a plain signal when a card is being leaned on too hard:
spending past a number they set, using too much of the card's limit, or
carrying EMIs that are large against what they earn. The point is to
notice and slow down. Card data arrives only when a statement is imported,
so this is a review of each statement, not a mid-month warning. The owner
accepted that.

## Goals

1. A budget per card, set once, carried forward.
2. A verdict for each statement: spent against budget, limit used.
3. EMI load across all loans against regular income.
4. An Overview tab with those figures and their trend.
5. A phone reminder before a statement's due date.

## Non-goals

- Mid-cycle warnings, or reading unbilled transactions.
- Budgets per category, or for Personal and group expenses not on a card.
- Advice, credit scores, or anything sent to a bank.
- Email reminders.

## Anti-goals

- A verdict must never be stale: marking a row Not mine or importing a
  corrected file changes it at once.
- Income amounts must not be shown or made recoverable. EMI load is a
  whole-number percent only.

## Approaches considered

- **A. Store the budget, compute the rest on read (chosen).** Figures come
  from `statement_lines` and `card_statements` each time.
- **B. Save a verdict at import.** Goes stale as soon as a row is sorted or
  marked.

The owner left the how to me; A is my call.

## Design

### Data

**`card_budgets`** (new): `card_id`, `effective_period` (YYYY-MM), `amount`.
The budget for a statement period is the latest row on or before it, the
same carry-forward rule income uses. The first budget set also covers
earlier statements. Deleted with the card.

**`due_reminders`** (new): `statement_id`, `sent_at`. One row per reminder
sent, so the daily job never sends twice.

Nothing else is stored.

### Measures (pure functions, `src/lib/cardReview.ts`)

All per card and statement.

- **Spent** = sum of the statement's non-credit lines, minus lines marked
  Not mine. Lines are the ones filed under that statement.
- **Against budget**: under 80% "On track", 80% to 100% "Close", above
  "Over by ₹X". No budget set: the figure alone, with "Set a budget".
- **Limit used** = `total_due / credit_limit` from the statement summary,
  as a whole percent. Above 30% "Heavy", above 50% "Very heavy". Shown as
  "n/a" when either figure is missing (ICICI's CSV has no summary).
- **EMI load** (per user, not per card) = sum of the latest instalment
  (principal + interest) of every active loan, as a whole percent of the
  current month's regular income. Above 30% "Heavy". No regular income
  set: the rupee figure only, with a prompt to add income.

Budget is judged per statement, not per calendar month (decided): a
calendar month is complete only when the next statement arrives.

### Screens

**Overview tab**, first tab on `/statements`, the default once any
statement exists.

```
[All cards] [HDFC ••7043] [ICICI ••2210]

HDFC ••7043 · November statement · due 2 Dec · ₹52,300
  Spent        ₹44,970 of ₹40,000 [edit]     Over by ₹4,970
  Limit used   35% of ₹1,50,000              Heavy
  [bars: last 6 statements against the budget line,
   stacked Personal / Groups / Not mine / Not added]
  [line: limit used, last 6 statements]

EMIs   ₹11,450 a month · 10% of regular income
  [bars: EMI total per month, last 6 statements]

Where it went (latest statement)   [category donut]
```

- One block per card, latest statement first; a card chip narrows to one.
- **edit** sets the budget: an amount, applying from this statement on.
- The stacked bar's Not mine part sits above the budget comparison and is
  drawn muted, since it is not counted as spent.
- The category donut uses each line's category: the expense's when added,
  else the suggested one. Not mine lines are left out.
- Charts reuse `src/components/charts/Charts.tsx`.

**Verdict after import.** Save statement opens Spends on that statement,
as the list design says. When Spends is opened that way, the card's block
for that statement (figures only, no charts) sits above the list. It is
computed from the saved lines, so it moves as rows are marked Not mine.
The import flow itself does not change. (My call.)

**Cards & statements tab.** Each statement's summary line gains its Spent
and Limit used verdict words.

### Due-date reminder

- From three days before a statement's due date: "HDFC ••7043: ₹52,300 due
  on 2 Dec". Sent as an in-app notification, and as a phone push to every
  device the owner has turned push on for. Tapping opens Overview.
- Only for statements with a due date and a total due above zero, and only
  the latest statement of each card.
- Sent once per statement. If the day three days before was missed (a
  statement imported inside the window, a job that did not run), it is
  sent on the next run up to and including the due date, never after.
- No way to tell the app the bill was paid is added; the reminder is sent
  once regardless.
- The off switch is per account: a new column on `app_users`, on by
  default, shown on Profile beside the push toggle. Off silences both the
  in-app notification and the push. A user with no push device still gets
  the in-app one. (My calls.)
- Needs a scheduled job, which the app does not have: a daily Vercel cron
  hitting a new route protected by `CRON_SECRET`. This is new
  infrastructure and a new env var; the owner must set it in Vercel.
- `notifications` and `pushToUsers` are group-shaped today (a group id is
  required). They are widened to allow a notification with no group and
  no actor: the link it opens, marking it read, the list's group-name
  line, and the push title and tag all assume a group today. A new type,
  `card_due`.
- Build order: this piece is built after the card list is built, not only
  designed; it reads tables that do not exist until then.

### Code shape

- `prisma/schema.prisma` + `db/` SQL: `card_budgets`, `due_reminders`,
  the reminder switch, nullable group on notifications.
- `src/lib/cardReview.ts`: the measures. `src/lib/cardBudgets.ts`: storage.
- `src/lib/actions/cards.ts`: set budget.
- `src/app/(app)/statements/`: Overview tab, verdict block.
- `src/app/api/cron/card-due/route.ts` and `vercel.json` crons.
- Behind `statementsEnabled()`, like the rest.

### Tests

A new run for the measures: thresholds at their edges, Not mine left out,
credits left out, missing limit, no budget, budget carry-forward, EMI load
with and without regular income, ended loans left out. The reminder's
"which statements are due in three days" as a pure function.

## Left to the builder

Chart details, phone layout, wording, the notification settings control,
following `RULES.md` and the existing Summary page.
