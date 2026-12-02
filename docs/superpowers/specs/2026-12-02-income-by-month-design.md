# Income by month: design

Date: 2026-12-02. Status: awaiting approval. Second of three; follows
`2026-12-02-card-spends-ledger-design.md`, feeds
`2026-12-02-card-budget-review-design.md`.

## Intent

Income is one fixed monthly amount today. Real income is not: pay can vary,
and money also arrives as FD interest, awards, gifts and returns booked
from stocks, mutual funds or crypto, on no fixed date. To judge a month's
spending and what a person can afford, the app has to know what came in
that month. People should be able to record it themselves at any time, and
be asked lightly so it does not get forgotten.

## Goals

1. A repeating regular income, entered once, as today.
2. Any single month can carry its own regular amount without changing later
   months.
3. Extra income as dated entries with a type and an optional note.
4. A month's income is regular plus extras, and savings uses that total.
5. A regular-only figure is available for affordability measures.
6. A skippable monthly question about extra income.
7. Amounts stay as private as they are today.

## Non-goals

- Reading income from bank statements or any file.
- Tax, or tracking investments themselves. An entry is just money in.
- Income in groups. It is the user's own, as today.
- Future-dated income. Entries are for this month or earlier.

## Anti-goals

- Savings percentages already shown for past months must not change unless
  the user adds or edits something for that month.
- No screen other than the profile's revealed view may show an income
  amount or let it be worked out exactly.

## Approaches considered

- **A. Keep the repeating amount, add entries beside it (chosen).**
  `user_incomes` and its carry-forward rule stay. A new table holds dated
  entries. Income for a month is computed on read. No conversion of stored
  data.
- **B. One row per month for everything.** Needs a salary row generated
  each month for every user and a rewrite of stored history.

The owner left the how to me; A is my call.

## Design

### Data

`user_incomes` is unchanged: the regular amount from an effective month on.

**`income_entries`** (new):

| Column | Notes |
|---|---|
| `id`, `user_email` | |
| `month` | YYYY-MM the money came in. Not in the future |
| `kind` | `regular`, `bonus`, `interest`, `gift`, `returns`, `other` |
| `amount` | positive |
| `note` | optional, up to 60 characters |
| `created_at`, `updated_at` | |

- Labels: Regular (this month only), Bonus or award, Interest, Gift,
  Investment returns, Other.
- `kind = regular` is the month's own regular amount. At most one per user
  and month. It replaces the carried-forward amount for that month only.
- Every other kind is an extra. Any number per month.

### Math (`src/lib/incomeMath.ts`, pure)

- `regularForMonth(history, entries, month)`: the month's `regular` entry
  if there is one, else `incomeForMonth(history, month)` as today.
- `extrasForMonth(entries, month)`: sum of the extras.
- `totalForMonth` = regular + extras. Null only when there is no regular
  amount and no extras.
- `savingsPercent` and `savingsByMonth` take the total. `monthFinance`
  likewise.
- With no entries, every result equals today's. That is the regression
  test.

### Screens

**Profile, Income section** (replaces the single income field). Masked
until the eye button, as today; revealing fetches amounts and entries.

```
Income                                         [eye]
Regular income        ₹1,20,000 a month   [Change]   from Apr 2026

[<] November 2026 [>]
Regular                         ₹1,20,000     [Set for this month only]
Interest    FD maturity           ₹8,400      [edit]
Gift                              ₹5,000      [edit]
Total                           ₹1,33,400
                                              [Add income]
```

- **Change** keeps today's behaviour: new amount, applies from a chosen
  month, replacing any later changes. It also removes the `regular`
  entries of that month and later, and the form says so ("replaces any
  later changes, including amounts set for single months"). Extras are
  never touched. (My call: the new amount is what the user says they earn
  from then on.)
- **Set for this month only** writes or edits that month's `regular` entry;
  clearing it returns the month to the repeating amount.
- **Add income**: type, amount, month (default the month on show), note.
- Entries can be edited and deleted. Months run back 24, as the income
  month picker does today.

**Monthly question.** On the first visit after a month ends, once: "Anything
extra come in during November?" with Add income and Skip. It reuses the
income popup's place and never shows together with it. It is asked of
anyone who has a repeating amount or any entry. Answering
either way records the month so it is not asked again. (My call: stored as
the last month asked on `app_users`, next to the existing prompt fields.)

**Elsewhere.** The Personal page and home keep showing only the savings
percent, now from the total. No amounts are added anywhere.

**What "income set" means.** Today one test (a repeating amount exists)
gates four things. It splits (my call):

- The income popup and the "Add your monthly income" banners: still on a
  repeating amount existing. Someone with only extras is still invited to
  add their regular income.
- The Profile eye button and reveal: a repeating amount or any entry.
- The monthly question: the same.

### Privacy

Entries are read only by server code and by the reveal action. The savings
percent stays a whole number. Notes are free text the user writes and are
shown only in the revealed view.

### Code shape

- `prisma/schema.prisma` + a `db/` SQL file: `income_entries`, and the
  last-asked month on `app_users`.
- `src/lib/income.ts`: list, add, edit, delete entries.
- `src/lib/incomeMath.ts`: the functions above.
- `src/lib/actions/income.ts`: entry actions, the monthly question's answer.
- `src/lib/actions/profile.ts`: `revealIncomeAction` also returns entries.
- Every caller of `incomeForMonth` for savings (`src/app/(app)/page.tsx`,
  `src/app/(app)/g/[ctx]/page.tsx`) moves to the total.
- Onboarding is unchanged.

### Tests

`npm run test:money`: totals with and without entries, a month's own
regular amount, extras only, no income at all, savings unchanged when there
are no entries.

## Left to the builder

Component breakdown, phone layout, exact wording, validation messages,
following `RULES.md` and the existing profile form.
