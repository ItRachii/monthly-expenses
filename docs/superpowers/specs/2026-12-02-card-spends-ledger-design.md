# Card spends ledger: design

Date: 2026-12-02. Status: awaiting approval.

## Intent

Statement import today is a one-way funnel: read a file, tick rows, add them
to one place, and everything not ticked is thrown away. For budgeting and
tracking, the owner wants the opposite: one place that holds everything the
cards were charged, across months and years, where each row says where it
went. Because a card is often used for other people, the list must make it
plain which spends were the owner's, which went to a group, and which went
nowhere. EMIs must be readable loan by loan, so two EMIs on one card are
never mixed up.

## Goals

1. Every row of an imported statement is saved, not only the ones added as
   expenses.
2. One list of card spends, filterable by card, year, month, kind and
   status.
3. Each row shows its status: Personal, a group's name, or Not added.
4. Rows are sent to Personal or a group from the list, any time after the
   import, several at once, to different places within one statement.
5. EMIs are shown per loan with an editable name, progress and cost.
6. A row that was for someone outside the app can be marked Not mine, with
   who it was for, and is kept out of the owner's own spending.

## Non-goals

- Budgets, limits, alerts and new charts. Wanted by the owner, as the next
  project on top of this one, with its own design. This design only makes
  sure the list gives that project what it needs: every row dated, with a
  category, an amount and a status.
- Tracking what a Not mine person owes or has paid back. The mark is a
  label, not a balance.
- Splitting one row across two destinations, or choosing the split from the
  list. A row becomes one expense, paid by the owner, split equally, as
  today; the split is edited on the expense.
- New banks or file formats. The reading pipeline is untouched.

## Anti-goals

- Not-added rows must never count in Personal totals, summaries or group
  balances.
- The same card spend must never become two expenses.
- Nothing the redaction step removes today may start reaching the server.

## Approaches considered

- **A. Save the statement, sort it in the list (chosen).** Import saves all
  rows; the list is where rows are sent to Personal or a group. One place
  does the sorting, and a statement can be split across groups in one sitting.
  Costs the most: ticking, categories and duplicate checks move from the
  import screen into the list.
- **B. Keep the import screen, save the leftovers.** Less work, but two
  screens do the same job and splitting across groups stays several passes.
- **C. Save every row as a Personal expense with an "unsorted" flag.** No
  new table, but it inflates Personal totals until everything is sorted.
  Ruled out by the first anti-goal.

The owner picked A.

## Constraints

- Stays behind `statementsEnabled()`.
- Files are still read in the browser. The PDF, password, name and address
  block, card numbers beyond the last four, references and loan numbers
  still never leave it.
- Privacy model change (decided): every row's date, cleaned description,
  amount, kind, part amounts and suggested category is now sent on save,
  not only chosen rows. `docs/statements/README.md` is updated to say so.
- Schema changes ship as a `db/` SQL file plus `prisma/schema.prisma`, the
  way the earlier statement migrations did, applied before the code.

## Design

### Data

**`statement_lines`** (new), one per statement row:

| Column | Notes |
|---|---|
| `id`, `statement_id` | FK to `card_statements`, cascade on delete |
| `owner_email` | the importer |
| `position` | order in the statement |
| `kind` | `domestic`, `international`, `emi` |
| `date`, `description`, `amount`, `credit` | amount is the row total, always positive |
| `parts` | JSON: `kind`, `label`, `amount` only. No reference tokens or keys |
| `foreign` | JSON or null: currency, amount, rate, effective rate |
| `instalment` | "3 of 12" or null |
| `loan_key`, `loan_last4`, `instalment_no` | EMI rows only |
| `category` | the suggested category |
| `import_key` | from `importKeyFor`; null on lines made from older expenses |
| `untraced_ref_key` | for a lone GST charge whose instalment is not on record |
| `expense_id` | FK to `expenses`, set null on delete. The row's status |
| `linked` | true when the expense was entered by hand and linked, not made from the row |
| `not_mine_for` | null, or who the spend was for: free text, up to 40 characters |

**Not mine.** A row with `not_mine_for` set has the status Not mine and
shows the name ("Not mine · Dad"). It never has an expense: marking is
offered only on Not-added rows, and adding a marked row clears the mark.
The name is whatever the owner types; names used before are suggested. It
is stored as typed, like an expense description. (My call: a text label on
the row, not a list of people, since these are people outside the app.)

**Status is the stored link.** `expense_id` null means Not added; otherwise
the status is that expense's place, Personal or its group. Deleting the
expense anywhere clears the link, so the row returns to Not added with no
extra write. A row keeps showing its group after the owner leaves that
group, because the expense still exists; Take back is not offered there.
(My call, changed after review: a stored link instead of joining on
`import_key`. The key changes between a PDF and a CSV of the same
statement and when a GST charge is renamed, so it cannot carry status.)

**One line per spend per card.** A line is identified within its card, not
within one statement. Saving a statement matches each row against the
card's existing lines: by `import_key` first, else by same day and amount
(the nth such row to the nth such line). A matched line is updated in place
and keeps its expense link; it stays under the statement that first held
it. So a second file type, a file whose month was read differently, or a
legacy line never produces a second line for one spend. The confirmation
screen says how many rows were already on file. Lines of the same card and
month that the new file no longer has are removed only if Not added.

**GST charges.** A Not-added GST line keeps `untraced_ref_key`. When
`saveLineage` records the instalment with that reference, the line takes
the lineage name and the key is cleared, the same moment pending expenses
are renamed today. `gst_pending` stays tied to expenses: its record is
made when a still-untraced line is added.

**`loans`** (new), one per `(owner_email, loan_key)`: `name` (editable),
`loan_last4`, `card_id`, and what a statement's loan summary prints when it
has one: `type`, `booked_on`, `amount`, `tenure_months`, `rate_pct`,
`principal_outstanding`, `remaining_months`. `emi_instalments` is unchanged
and still holds the instalments. A loan row is created when its first
instalment is saved, named `Loan ••<last4>` until renamed. Loan-summary
figures are matched to a loan by last four digits on the same card; when
two loans on a card share them, the figures are skipped. (My call.)
Tenure comes from the loan summary, else from the "n of m" on a row.

**Older statements.** A one-off step in the migration creates a line for
each expense already linked to a statement, so nothing imported before
disappears from the list. The line copies the expense's `import_key` when
it has one and points at the expense. Those statements show only the rows
that were added, with a note to import the file again for the rest;
importing it matches the old lines by the rule above. (My call.)

### Importing

1. Pick a file. Reading, redaction, parsing and lineage run as today.
2. A confirmation screen replaces the tick-and-add screen: card, month,
   summary figures, counts and totals by kind (spends, EMI, credits),
   warnings, lines that could not be read, and missing earlier instalments.
   If the file names no card or month, the last four digits and the month
   are asked for here; a statement cannot be saved without them.
3. **Save statement** stores the summary, every line and the EMI lineage in
   one transaction, then opens Spends on that statement's rows, filtered
   to Not added.

Importing the same card and month again follows the matching rule under
Data. A re-import never adds or deletes expenses.

### `/statements`: one home, three tabs

An **Import statement** button sits at the top of every tab. The Statements
tab under Personal is removed; `/g/personal?tab=statements` redirects here.

**Spends** (default)

```
[All cards] [HDFC ••7043] [ICICI ••2210]        [2026 v] [Nov v]   Search
[All] [Personal] [Groups v] [Not mine] [Not added]     [All kinds v]

Charged ₹48,320   Personal ₹21,400   Groups ₹9,850   Not mine ₹5,350   Not added ₹11,720

[ ] 12 Nov  Swiggy                     Food       ₹640     Personal
[ ] 11 Nov  Decathlon                  Shopping   ₹4,200   Goa trip
[ ] 10 Nov  Apollo Pharmacy            Health     ₹1,150   Not mine · Dad
[ ] 08 Nov  Netflix   Intl             Bills      ₹649     Not added
[ ] 05 Nov  EMI 4 of 12 · iPhone       EMI        ₹6,900   Personal
    03 Nov  Payment received                      +₹30,000

2 selected · ₹1,799    Add to [Personal v] [Add]    [Mark not mine]
```

- **Mark not mine** on ticked Not-added rows asks who it was for, once for
  the selection. A Not mine row has **Clear mark**, which returns it to
  Not added.
- The strip's first figure is everything the cards were charged. Personal
  is the owner's own spending and never includes Not mine or Not added.
- Filters: card, year, month, status (All, Personal, each group, Not mine,
  Not added), kind (domestic, international, EMI), text search. Picking a year
  with no month groups the rows by month with a subtotal per month.
- Year and month mean the row's own transaction date (decided), so a
  month's total is what was spent that month and will not equal a
  statement's total due. A separate statement filter, set only by the
  links from Cards & statements and from a fresh import, shows one
  statement's rows whatever their dates, with a chip to clear it.
- The totals strip follows the filters. Credits (payments, refunds) are
  listed, greyed, never selectable and left out of every total.
- A row opens to its parts (base, markup, GST, principal, interest), the
  exchange rate for international rows, and its statement.
- A status pill for an added row links to that expense's page.
- Not-added rows can be ticked. A bar then offers a destination (Personal
  or any group the owner is in) and adds them. The category is the
  suggested one, editable on the row before adding.
- Before adding, the existing duplicate check runs. A row that looks like
  an expense already entered by hand can be linked to it or added anyway,
  using today's dialog. Linking sets the line's `expense_id` and `linked`,
  and the expense's `import_key` and `statement_id`; the expense's date,
  amount, description and category are left as the owner wrote them. (My
  call: unlike today's Replace, which overwrites them.)
- An added row has **Take back**: it deletes the expense, with the usual
  confirmation and group notification when it sits in a group, and the row
  returns to Not added. Offered only for expenses the owner may delete. On
  a linked hand-entered expense it only removes the link.
- An untraced GST charge keeps its "GST pending" pill and behaviour.

**EMIs**

```
2 active EMIs · ₹11,450 a month

iPhone  [rename]      HDFC ••7043 · loan ••8470 · Smart EMI
  Instalment 4 of 12 · ends Jul 2027 · ₹6,900 a month
  Paid ₹27,600: principal ₹24,100 · interest ₹2,966 · GST ₹534
  Outstanding ₹48,200          GST pending on 1
  > instalments (date, principal, interest, GST, total, where it went)

Laptop  [rename]      HDFC ••7043 · loan ••1193 · Smart EMI
  Instalment 9 of 9 · ended Nov 2026 · ₹4,550 a month
```

- One block per loan, told apart by name, card and loan last four digits.
- Tenure, end month and outstanding appear only when known.
- Active means an instalment was billed in the latest statement on file for
  that card, and the tenure, when known, has not run out. Ended loans sit
  below, collapsed.
- Each instalment shows where it went, with the same status pills as Spends.
- "Forget this loan" removes the loan's instalments, as today, and its
  loan row with the name. Its EMI lines stay in Spends, shown as
  `loan ••<last4>`; importing a statement with that loan brings it back.
- EMI rows that print no loan number cannot be tied to a loan. They appear
  in Spends as EMI rows and at the bottom of this tab under "Other EMI
  charges".

**Cards & statements**

Today's card and statement blocks, with the summary figures and the remove
actions unchanged. The list of expenses under a statement is replaced by
one line, "42 rows · 30 added · 12 not added", linking to Spends filtered
to that statement. Removing a statement or card deletes its lines along with
what it deletes today.

### Code shape

- `src/lib/statements/` pipeline: unchanged.
- New `src/lib/statementLines.ts`: save lines, list lines with status for a
  card, year and month, totals. Status and totals are pure functions so
  they can be tested without a database.
- `src/lib/actions/statements.ts`: `saveStatementAction` (summary, lines,
  lineage), `addLinesAction` (line ids, destination, categories; builds on
  today's `importStatementAction` body), `takeBackLineAction`.
- `src/lib/loans.ts`: loan rows, rename, loan-summary figures.
- Screens under `src/app/(app)/statements/`: the page with tabs, the import
  confirmation, Spends, EMIs. `CardStatements` and `LoansPanel` move here.
- The list loads one year of row dates, or one statement, at a time
  through search params; card, month, status, kind and search filter in
  the browser.

### Tests

- `npm run test:statements`: rows to line payloads for the HDFC and ICICI
  fixtures, including EMI rows and credits.
- A new run for status and totals: Personal, group, Not mine, Not added,
  credits left out, taken-back row, legacy line.
- `npm run test:duplicates`: linking a row to a hand-entered expense.

## Left to the builder

Component breakdown, exact Prisma and SQL, how the totals strip and bars
lay out on a phone, empty states, and wording, following `RULES.md` and the
existing screens.
