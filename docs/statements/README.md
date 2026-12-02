# Card statement import: architecture

Single source of truth for how `/statements` turns a credit card PDF into
rows, summaries and EMI lineage, and keeps every row as a card spend. The
page has three tabs: Spends (every row and its status), EMIs (one block per
loan) and Cards & statements (the summaries, and removing a statement or a
card). Bank layouts and their edge cases live in one file per bank:

- [hdfc.md](./hdfc.md)
- [icici.md](./icici.md)

Three file formats are read: PDF, Excel (.xlsx) and CSV. PDFs go through
text extraction and a line grammar. Spreadsheets are read as a grid, by
column header and cell label, which needs no guessing. Both end in the same
row builder, so EMI pairing, GST joins and forex markup follow one set of
rules.

Code: `src/lib/statements/` (pipeline), `src/lib/statements/ledger.ts`
(status, totals, filters and line matching, no database),
`src/lib/statementLines.ts`, `src/lib/cards.ts` and `src/lib/loans.ts`
(storage), `src/app/(app)/statements/` (the import screen and the three
tabs: `Spends.tsx`, `Emis.tsx`, `CardsAndStatements.tsx`).
Tests: `npm run test:statements` (`tests/statements/run.ts`), which runs the
real pipeline against the fixture PDFs and the anonymised lines of real
statements. Add every new layout and edge case there. `npm run test:ledger`
(`tests/ledger/run.ts`) checks status, totals, filters, line matching and
statement counts without a database.

## Privacy model

The PDF is read in the browser with pdf.js. It is never uploaded, and a
locked PDF's password stays on the page. Saving a statement sends every
row, not only the rows the user adds as expenses:

| Sent to the server | Never sent or stored |
|---|---|
| Every row's date, cleaned description, amount, kind, part amounts and suggested category | The PDF, the password, the name and address block |
| Summary figures (dues, payments, limits, due date) | Full or masked card numbers beyond the last four digits |
| Last four digits of the card, bank, product name | Transaction references, loan numbers, phone, email, PAN, CKYC |
| Keyed hashes of loan numbers and references, last four digits of loan numbers | The digits behind those hashes |
| A loan summary's figures (type, booked on, amount, tenure, rate, outstanding) | Reference tokens inside a row's parts |

A Not mine row stores who it was for as the owner typed it, like an
expense description. It is never sent anywhere else.

The keyed hashes are HMAC-SHA256 under a salt the server derives from
`PII_SECRET` and the user id (`loanSaltFor` in `src/lib/loans.ts`). The
same loan or reference keys the same way in every statement of one user,
so joins are exact, and nobody without the secret can compute or reverse a
key. The salt is sent to the browser for that user only.

## Pipeline

```
PDF  ──pdf.js──▶ positioned text items ──lines.ts──▶ lines per page
     ──redact.ts──▶ allow-list + masking ──parse.ts──▶ transaction lines ─┐
XLSX ──exceljs (xlsx.ts)──▶ grid ─┐                                        ├─▶ buildRows ─▶ rows, summary, card
CSV  ──parseCsv (sheet.ts)──▶ grid ┴─▶ sheet.ts: header columns, labels ──┘
     ──lineage.ts (browser)──▶ keyed hashes, GST traced to instalments on record
     ──actions──▶ card statement summary, statement lines, EMI instalments, loans
     ──Spends──▶ expenses, only for the rows the user adds
```

### 1. Text extraction (`lines.ts`, `pdf.ts`)

pdf.js gives text items with coordinates in drawing order. Items are
grouped into rows by their y position (tolerance 35% of the font size) and
joined by x gaps. Each row also keeps where every item sits on the page
(`itemsToPage`), which the summary reader uses to pair figures with the
label printed above them; nothing else uses positions. The legacy pdf.js build is used in the browser because
its encrypted-file path needs `Map.prototype.getOrInsertComputed`, which
older phone browsers lack.

### 2. Redaction (`redact.ts`)

Runs before anything is parsed, kept or shown.

1. Allow-list: only section headings (7 words or fewer, naming a section)
   and lines that start with a date survive. The name and address block,
   contact details and the account summary never enter the parser.
2. Deny-list on the survivors: emails, masked and grouped card numbers,
   phones, PAN, and any unbroken run of 8 or more digits, even glued to
   letters (`IGST-VPS2723…`). A digit run becomes a per-parse pseudonym
   `[ref:xxxx]` (salted hash, fresh salt each parse) so equal numbers can
   still be paired within one statement.

The "Anonymised statement text" box on the screen shows exactly these
lines, plus canonical section labels and the summary labels and figure
rows. A section heading is reduced to its name because a heading can share
its line with the header column next to it.

### 3. Parsing (`parse.ts`, `summary.ts`, `dates.ts`)

One tolerant line grammar covers both banks:

```
<date>[|] [time] [serial] <description…> [points] [foreign amount] [₹|C] <amount> [Cr|+] [junk]
```

Rows are then built:

- **Domestic / international / EMI** by section heading or foreign currency.
- **Charges fold into what they belong to**, in this order of confidence:
  1. Exact: a GST line citing the `(Ref# …)` of a line in the statement.
  2. Adjacency: fee then GST, or EMI principal, interest, GST as neighbours.
  3. Amount ratio: forex markup 1% to 5.5% of an international purchase;
     GST 18% of a markup, or 18% of 3.5% of a purchase when the markup is
     inside the rate; GST 18% of an instalment's interest on the same date.
  A second pass (`resolveOrphans`) repeats this for charges printed before
  the line they belong to.
- What is left alone is `untraced`.
- Each row has a total, its parts, a suggested category, and for
  international rows the printed and effective exchange rates.

The summary box is read from labels and figures only (`summary.ts`): on
one line, or a label row followed by a figure row. With positions, a label
takes the first figure below it in its own column, which is what HDFC's
2026 box needs (see hdfc.md); from lines alone, figures follow labels in
reading order. The card is identified
by its last four digits, from the masked number or from HDFC's file name,
never more.

### 3b. Spreadsheets (`sheet.ts`, `xlsx.ts`)

A workbook is read with exceljs, loaded on first use like pdf.js. A CSV is
split by `parseCsv` (quotes, CRLF, comma, semicolon or tab). Both become a
grid of cells; the other cells of a merged area are blank.

- **Transaction table**: found by its header row. Every header cell must be
  a known column: date, description, amount, debit and credit, Dr/Cr,
  transaction type, foreign amount, or one that is never read (name,
  customer, rewards, reference, serial). The table ends at a title row or a
  row with no date.
- **What is read**: only the date, description, amount, Dr/Cr and type
  cells of each row. The description is redacted with the same deny-list as
  a PDF line before anything looks at it. The customer-name column, which
  holds the name and CKYC ID on HDFC's export, is never read.
- **Summary**: a cell whose text is a summary label, with its figure in the
  next cell to the right, else the cell below. Labels are not read inside
  reward-point, loan or GST blocks, whose "Opening Balance" or "Total" mean
  something else. A label whose value cell is blank is not a title.
- **Card**: only cells that mention "card" are passed on, for the last four
  digits.
- **Loan summary** and **GST summary** tables are read when present. A
  loan's figures are stored on its row in `loans`, matched by the loan
  number's last four digits on the same card, and skipped when two loans
  share them. The loan number itself is never stored. The GST summary's
  total is checked against the GST lines read, and a difference is a
  warning.
- Dates: `dd/mm/yyyy`, `dd Mon, yyyy`, ISO `yyyy-mm-dd`, and date cells.
  Amounts: numbers, Indian grouping, `₹`, `Cr`/`Dr` suffixes, a minus sign
  or brackets for credits.
- A password-protected workbook and old `.xls` files cannot be read; the
  screen says to save an unprotected `.xlsx` or CSV copy.

### 4. Lineage (`lineage.ts`, browser)

- Loan numbers and references become stable keyed hashes (`applyKeys`), and
  the digits are dropped from memory. Leading zeros are dropped before
  keying (`canonicalDigits`), because formats differ: the PDF prints a loan
  as `00000266258470`, the spreadsheet as `0 0000266258470`, its loan
  summary as the number `266258470`. A statement read from a PDF and the
  next one read from a spreadsheet therefore trace to each other.
- A lone GST charge is traced to an instalment on record (`resolveLineage`):
  exact by reference first; by date and 18% of interest only when no
  reference is printed and exactly one instalment fits.
- Earlier instalments not on record are reported, with the statement month
  to upload, derived from the instalment number and date.
- A GST charge that stays untraced is saved as a line with the cited
  reference's key (`untraced_ref_key`), and Spends shows it as GST pending.
  It can still be added: the server then records it in `gst_pending`, and
  the expense shows a warning icon whose hover text and tap note say what is
  missing and which statement to upload. When that statement is uploaded,
  `saveLineage` ends with `resolvePendingGst`: the instalment whose
  reference key matches gets its GST, the expense is renamed to the lineage
  name (`GST on EMI #1 interest (loan …8470, Aug 2026)`) and the warning is
  cleared. The line takes the same name and loses its key
  (`renameTracedGstLines`). Statements can therefore be uploaded in any order.

### 5. Storage

| Table | Holds |
|---|---|
| `expenses` | Rows the user added, paid by the user, split equally; `statement_id` and `import_key` tie each to its statement and row |
| `cards`, `card_statements` | One card per (user, bank, last four); one summary per (card, month) |
| `statement_lines` | One line per card spend: date, description, amount, kind, credit, parts, foreign amount, loan key and last four, suggested category. Its status is its link: the expense made from it (cleared when that expense is deleted), or a Not mine name, or neither (Not added) |
| `loans` | One per (user, loan key): the name the user gave it, the loan's last four digits, its card, and the loan summary's figures |
| `emi_instalments` | One row per (user, loan key, date): principal, interest, interest reference key, GST once billed, statement months |
| `gst_pending` | GST charges added before their instalment was on record: expense, reference key, amount, date, statement month; `resolved_at` and the instalment once traced. Deleted with the expense |

Saving the same month again replaces its summary. Its rows are matched to
the card's lines on file, by import key first, else by day and amount, so
a spend keeps one line and its status. Everything is filed under the
user's own id, never a group.

Removing a statement or a card deletes its lines with it, along with the
expenses and EMI records it deletes. A line whose expense sits in a group
the user has left goes too; the expense stays. Hand-entered expenses that
were linked to a row are kept and unlinked. The confirmation counts the
card rows that go, and its Excel export has a Card rows sheet with every
line and its status first.

Statements imported before lines were saved have a line only for each row
that was added. Cards & statements says so; importing the file again fills
in the rest.

## Edge cases that hold across banks

- The `EMI` badge on a purchase means "eligible for conversion", not an
  instalment. It is dropped unless the line is an instalment itself.
- A "PAYMENT RECEIVED" transaction line must not be read as the summary's
  payments figure; summary parsing skips date-led lines.
- A merchant with the same name as a card product (Swiggy, Flipkart) must
  not become the product; the product only counts next to the word "card"
  in the header.
- Credits are saved as lines and listed, but cannot be added: expenses are
  positive. They are in no total.
- Importing the same statement twice no longer creates the rows twice.
  Each row lands on its line already on file (see Storage), so a PDF and a
  spreadsheet of one month, or a month read differently, give one line per
  spend. A re-import never adds or deletes expenses.
- Tracing a pending GST charge renames the expense even if its description
  was edited in between. The amount, date and category are never touched.
- Scanned (image) PDFs are not read.
- Spreadsheet exports carry no foreign-currency amount on HDFC, so
  international rows from a spreadsheet show no exchange rate. The PDF has it.
- Add-on card rows are not told apart: the column that says whose card it
  was is the name column, which is never read.

## Card review and due reminders

The Overview tab judges each statement from its saved rows, on every load:

- **Spent** is every charge on the statement except credits and rows marked Not mine. Against the card's budget it reads On track (under 80%), Close (80% to 100%) or Over by the difference.
- **Limit used** is the total due as a share of the credit limit. Above 30% is Heavy, above 50% Very heavy. It shows n/a when the statement has no summary (ICICI's CSV).
- **EMI load** is every active loan's latest instalment against this month's regular income, as a whole percent, shown as "over 100%" above that. Income itself is never sent to the page.

A budget is stored per card from a statement on. Nothing else is stored; see `src/lib/cardReview.ts`.

### Due-date reminders

A daily Vercel cron (`vercel.json`, 03:30 UTC, 09:00 in India) calls `/api/cron/card-due`. For each card's latest statement with a due date and something to pay, it sends one reminder, from three days before the due date up to and including it, never after: "HDFC ••7043: ₹52,300 due on 2 Dec". It goes to the owner as an in-app notification and as a push to every device they turned push on for. Tapping it opens the Overview. `due_reminders` records each one sent, so a statement is reminded about once, even when re-imported.

The owner can turn reminders off on Profile ("Card due reminders"); off silences both.

**Setup:** set `CRON_SECRET` in Vercel (Production). Vercel sends it to the job; the route refuses any request without it, and does nothing at all when it is not set. The route sits outside the sign-in middleware for that reason.
