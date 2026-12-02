# Card Spends Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save every row of an imported card statement and give `/statements` three tabs (Spends, EMIs, Cards & statements) where rows are sent to Personal or a group, marked Not mine, or left Not added.

**Architecture:** A new `statement_lines` table holds one row per card spend, with a nullable link to the expense made from it; status is that link. A pure module decides status, totals, filtering and how a re-imported file's rows match lines already on file; server code only loads and writes. The browser reading pipeline in `src/lib/statements/` is not touched.

**Tech Stack:** Next.js App Router (server actions), Prisma on Supabase Postgres, Tailwind, `tsx` test runs with a local `check()` helper (see `tests/duplicates/run.ts`).

**Spec:** `docs/superpowers/specs/2026-12-02-card-spends-ledger-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Everything stays behind `statementsEnabled()` (`src/lib/features.ts`).
- Files are read in the browser only. Never send: the file, its password, reference tokens or keys inside `parts`, loan numbers, card digits beyond the last four.
- Not-added and Not mine rows never count in Personal totals, summaries or group balances: they are never expenses.
- One card spend never becomes two expenses or two lines.
- Schema changes ship as a `db/2026_12_*.sql` file plus `prisma/schema.prisma`, applied before the code. Additive only.
- An expense made from a row is paid by the owner and split equally (`SPLIT_EQUAL`), as `importStatementAction` does today.
- UI copy and code comments follow `RULES.md`: short plain sentences, no em-dashes.
- Tests are `tsx` scripts with `check(name, ok, detail)`; no database in tests.
- Do not change `docling-service/`, `src/lib/scanner/`, `src/lib/receipt/` or `src/app/api/scan/`.

## Review Focus

1. Same statement imported again as another file type (PDF then CSV, descriptions differ): no second line, expense links kept. Pinned in Task 3.
2. Two identical spends on one day (same amount, same text): stay two lines on every re-import. Pinned in Task 3.
3. A December to January statement: each row shows under the year and month of its own date. Pinned in Task 2.
4. Credits (payments, refunds): listed, never selectable, in no total. Pinned in Task 2.
5. A file that names no card or month: cannot be saved until the last four digits and month are given. Pinned in Task 4.

---

## File Structure

| File | Responsibility |
|---|---|
| `db/2026_12_statement_lines.sql` | Tables `statement_lines`, `loans`; backfill from linked expenses |
| `prisma/schema.prisma` | Models `StatementLine`, `Loan` |
| `src/lib/statements/ledger.ts` (new) | Pure: line types, `rowToLine`, `statusOf`, `ledgerTotals`, `filterLines`, `groupByMonth`, `matchLines`, `validateStatementHeader` |
| `src/lib/statementLines.ts` (new) | Server: `saveLines`, `listLedger`, `statementCounts`, `renameTracedGstLines` |
| `src/lib/loans.ts` | Loan rows: `upsertLoans`, `renameLoan`, extended `listLoans`, `deleteLoan` |
| `src/lib/actions/statements.ts` | `saveStatementAction`, `addLinesAction`, `linkLineAction`, `takeBackLineAction`, `markNotMineAction`, `clearNotMineAction` |
| `src/lib/actions/cards.ts` | `renameLoanAction` |
| `src/app/(app)/statements/page.tsx` | Tabs shell, loads data by search params |
| `src/app/(app)/statements/import/page.tsx` + `ImportStatement.tsx` (new) | Pick, read, confirm, save |
| `src/app/(app)/statements/Spends.tsx` (new) | The list |
| `src/app/(app)/statements/Emis.tsx` (new) | Loans |
| `src/app/(app)/statements/CardsAndStatements.tsx` | Moved from `g/[ctx]/CardStatements.tsx` |
| `tests/ledger/run.ts` (new) | Tests for `ledger.ts`; script `test:ledger` |

`src/app/(app)/statements/StatementImport.tsx` (1329 lines) is retired by Task 7. Its `NewCategoryDialog`, `DuplicatesDialog`, `RowDetails` and `SummaryGrid` move to `src/app/(app)/statements/parts.tsx` in the task that first needs them.

---

### Task 1: Schema and backfill

**Files:**
- Create: `db/2026_12_statement_lines.sql`
- Modify: `prisma/schema.prisma` (after `EmiInstalment`; add relations on `CardStatement`, `Card`, `Expense`)

**Interfaces:**
- Produces: Prisma models `StatementLine` and `Loan` with the fields below.

- [ ] **Step 1: Write `db/2026_12_statement_lines.sql`**

`statement_lines`: `id serial pk`, `statement_id int not null references card_statements(id) on delete cascade`, `card_id text not null references cards(id) on delete cascade`, `owner_email text not null`, `position int not null default 0`, `kind text not null` (`domestic|international|emi`), `date date not null`, `description text not null`, `amount double precision not null`, `credit boolean not null default false`, `parts jsonb not null default '[]'`, `foreign_info jsonb`, `instalment text`, `loan_key text`, `loan_last4 text`, `instalment_no int`, `category text not null default ''`, `import_key text`, `untraced_ref_key text`, `expense_id int references expenses(id) on delete set null`, `linked boolean not null default false`, `not_mine_for text`, `created_at timestamptz not null default now()`.
Indexes: `(owner_email, date)`, `(card_id, date)`, `(statement_id)`, `(card_id, import_key)`, unique `(expense_id)` where `expense_id is not null`. The key index is not unique: expenses imported before this change may already share a key, and the backfill must not fail on them; `matchLines` pairs one to one regardless. Enable row level security, as the other card tables do.

`loans`: `id serial pk`, `owner_email text not null`, `loan_key text not null`, `name text not null`, `loan_last4 text`, `card_id text references cards(id) on delete set null`, `type text`, `booked_on date`, `amount double precision`, `tenure_months int`, `rate_pct double precision`, `principal_outstanding double precision`, `remaining_months int`, `updated_at timestamptz not null default now()`, unique `(owner_email, loan_key)`. Row level security on.

Backfill, same file, idempotent (`where not exists` on `expense_id`):

```sql
insert into statement_lines (statement_id, card_id, owner_email, kind, date, description, amount, category, import_key, expense_id)
select e.statement_id, s.card_id, c.owner_email, 'domestic', e.date, e.item, e.amount, e.category, e.import_key, e.id
from expenses e
join card_statements s on s.id = e.statement_id
join cards c on c.id = s.card_id
where not exists (select 1 from statement_lines l where l.expense_id = e.id);

insert into loans (owner_email, loan_key, name, loan_last4, card_id)
select distinct on (owner_email, loan_key) owner_email, loan_key, 'Loan ••' || coalesce(loan_last4, '?'), loan_last4, card_id
from emi_instalments order by owner_email, loan_key, date desc
on conflict (owner_email, loan_key) do nothing;
```

- [ ] **Step 2: Add the two models to `prisma/schema.prisma`** with `@map` names matching the SQL, `foreignInfo Json? @map("foreign_info")`, `parts Json`, and relations `CardStatement.lines`, `Card.lines`, `Card.loans`, `Expense.statementLine StatementLine?`.

- [ ] **Step 3: Verify**

Run: `npx prisma validate && npx prisma generate && npx tsc --noEmit`
Expected: schema valid, no type errors.

- [ ] **Step 4: Apply the SQL to the development database** (`npm run db:push` or the SQL editor), then `select count(*) from statement_lines` equals `select count(*) from expenses where statement_id is not null`.

- [ ] **Step 5: Commit** `git add db prisma && git commit -m "Statement lines and loans tables"`

---

### Task 2: Pure ledger module: lines, status, totals, filters

**Files:**
- Create: `src/lib/statements/ledger.ts`, `tests/ledger/run.ts`
- Modify: `package.json` (add `"test:ledger": "tsx tests/ledger/run.ts"`)

**Interfaces:**
- Consumes: `StatementRow`, `PartKind`, `ForeignInfo`, `RowKind` from `src/lib/statements/types.ts`.
- Produces:

```ts
export interface LinePayload {
  position: number; kind: RowKind; date: string; description: string;
  amount: number; credit: boolean;
  parts: { kind: PartKind; label: string; amount: number }[];
  foreign: ForeignInfo | null; instalment: string | null;
  loanKey: string | null; loanLast4: string | null; instalmentNo: number | null;
  category: string; occurrence: number; untracedRefKey: string | null;
}
export interface LedgerLine extends Omit<LinePayload, "occurrence" | "untracedRefKey"> {
  id: number; statementId: number; cardId: string; period: string;
  gstPending: boolean;
  expense: { id: number; group: { id: string; name: string } | null; canEdit: boolean } | null;
  linked: boolean; notMineFor: string | null;
}
export type LineStatus =
  | { kind: "credit" } | { kind: "personal" } | { kind: "group"; id: string; name: string }
  | { kind: "notMine"; for: string } | { kind: "notAdded" };
export interface LedgerTotals { charged: number; personal: number; groups: number; notMine: number; notAdded: number }
export interface LedgerFilter {
  cardId: string | null; month: string | null;            // "MM" or null
  status: "all" | "personal" | "notMine" | "notAdded" | { groupId: string };
  kind: RowKind | "all"; search: string;
}
export function rowToLine(row: StatementRow, position: number, occurrence: number): LinePayload;
export function statusOf(line: LedgerLine): LineStatus;
export function canSelect(line: LedgerLine): boolean;   // true only for notAdded
export function ledgerTotals(lines: LedgerLine[]): LedgerTotals;
export function filterLines(lines: LedgerLine[], f: LedgerFilter): LedgerLine[];
export function groupByMonth(lines: LedgerLine[]): { month: string; lines: LedgerLine[]; charged: number }[]; // "YYYY-MM", newest first
```

- [ ] **Step 1: Write failing tests in `tests/ledger/run.ts`** (copy the `check`/`same` helpers from `tests/duplicates/run.ts`, end with `process.exit(failures ? 1 : 0)`). Build lines with a local `line(over: Partial<LedgerLine>)` factory whose defaults are a Not-added domestic debit of ₹100 dated `2026-11-10` on card `c1`. `ALL` is the filter that keeps everything (`{ cardId: null, month: null, status: "all", kind: "all", search: "" }`). `emiRow` is a `StatementRow` of kind `emi` with `loan: { token: null, key: "l_abcdefghijklmnop", last4: "8470", instalmentNo: 4 }` and `installment: "4 of 12"`; `gstRow` is a domestic row whose only part is of kind `gst`. Assertions:

```ts
// rowToLine drops reference tokens and keys from parts, keeps amounts.
const p = rowToLine({ ...emiRow, parts: [{ kind: "interest", label: "Interest", amount: 120, ref: "[ref:ab12]", refKey: "r_x" }] }, 3, 2);
check("rowToLine: parts carry no refs", same(p.parts, [{ kind: "interest", label: "Interest", amount: 120 }]));
check("rowToLine: untraced key only when untraced", rowToLine({ ...gstRow, untraced: true, taxRefKey: "r_k" }, 0, 1).untracedRefKey === "r_k" && rowToLine({ ...gstRow, untraced: false, taxRefKey: "r_k" }, 0, 1).untracedRefKey === null);
check("rowToLine: loan", p.loanKey === emiRow.loan!.key && p.instalmentNo === emiRow.loan!.instalmentNo && p.position === 3 && p.occurrence === 2);

check("status: credit wins", statusOf(line({ credit: true, notMineFor: "Dad" })).kind === "credit");
check("status: personal", statusOf(line({ expense: { id: 1, group: null, canEdit: true } })).kind === "personal");
check("status: group", same(statusOf(line({ expense: { id: 1, group: { id: "g", name: "Goa trip" }, canEdit: true } })), { kind: "group", id: "g", name: "Goa trip" }));
check("status: not mine", same(statusOf(line({ notMineFor: "Dad" })), { kind: "notMine", for: "Dad" }));
check("status: expense deleted returns to not added", statusOf(line({ expense: null })).kind === "notAdded");
check("select: only not added", canSelect(line({})) && !canSelect(line({ credit: true })) && !canSelect(line({ notMineFor: "Dad" })) && !canSelect(line({ expense: { id: 1, group: null, canEdit: true } })));

// Review Focus 4: credits are in no total.
const t = ledgerTotals([line({ amount: 640, expense: { id: 1, group: null, canEdit: true } }), line({ amount: 4200, expense: { id: 2, group: { id: "g", name: "G" }, canEdit: true } }), line({ amount: 1150, notMineFor: "Dad" }), line({ amount: 649 }), line({ amount: 30000, credit: true })]);
check("totals", same(t, { charged: 6639, personal: 640, groups: 4200, notMine: 1150, notAdded: 649 }));

// Review Focus 3: a row files under its own date, not the statement period.
const dec = line({ date: "2026-12-28", period: "2027-01" }), jan = line({ date: "2027-01-03", period: "2027-01" });
check("filter: month is the row date", same(filterLines([dec, jan], { ...ALL, month: "12" }).map((l) => l.date), ["2026-12-28"]));
check("group by month", same(groupByMonth([dec, jan]).map((g) => g.month), ["2027-01", "2026-12"]));
check("filter: status group", filterLines([line({}), line({ expense: { id: 2, group: { id: "g", name: "G" }, canEdit: true } }), line({ expense: { id: 3, group: { id: "h", name: "H" }, canEdit: true } })], { ...ALL, status: { groupId: "g" } }).length === 1);
check("filter: search is case-blind on description", filterLines([line({ description: "SWIGGY Bangalore" })], { ...ALL, search: "swig" }).length === 1);
```

- [ ] **Step 2: Run** `npm run test:ledger`. Expected: fails to import `ledger.ts`.
- [ ] **Step 3: Implement the functions above in `src/lib/statements/ledger.ts`.** No server or browser imports. Money sums go through `round2` from `src/lib/format.ts`. `rowToLine` uses `row.total` for `amount`, `row.installment` for `instalment`.
- [ ] **Step 4: Run** `npm run test:ledger`. Expected: every line `PASS`, exit 0.
- [ ] **Step 5: Commit** `git commit -am "Ledger: line shape, status, totals, filters"` (after `git add` of the new files).

---

### Task 3: Pure matching of incoming rows to lines on file

**Files:**
- Modify: `src/lib/statements/ledger.ts`, `tests/ledger/run.ts`

**Interfaces:**
- Produces:

```ts
export interface IncomingLine { index: number; date: string; amount: number; key: string }
export interface StoredLine { id: number; date: string; amount: number; importKey: string | null; statementId: number; hasExpense: boolean; notMine: boolean }
export interface MatchPlan {
  /** incoming index -> stored line id to update in place */
  update: Map<number, number>;
  /** incoming indexes with no stored line */
  create: number[];
  /** stored line ids of this statement the file no longer has, safe to delete */
  remove: number[];
}
export function matchLines(incoming: IncomingLine[], stored: StoredLine[], statementId: number): MatchPlan;
```

Rule: pair by `importKey === key` first, one to one. Then, among what is left, pair by same `date` and same amount in paise, the nth unpaired incoming row to the nth unpaired stored line (stored in `id` order). `remove` holds unpaired stored lines whose `statementId` is this one and that have no expense and are not Not mine.

- [ ] **Step 1: Write failing tests**

```ts
const inc = (index: number, date: string, amount: number, key: string) => ({ index, date, amount, key });
const st = (id: number, date: string, amount: number, importKey: string | null, o: Partial<StoredLine> = {}) => ({ id, date, amount, importKey, statementId: 7, hasExpense: false, notMine: false, ...o });

let m = matchLines([inc(0, "2026-11-03", 200, "K1")], [st(10, "2026-11-03", 200, "K1")], 7);
check("match: same file again, by key", same([...m.update], [[0, 10]]) && m.create.length === 0 && m.remove.length === 0);

// Review Focus 1: PDF then CSV. Keys differ, day and amount agree.
m = matchLines([inc(0, "2026-11-03", 200, "CSV1")], [st(10, "2026-11-03", 200, "PDF1", { hasExpense: true })], 7);
check("match: other file type keeps the line and its expense", same([...m.update], [[0, 10]]) && m.create.length === 0);

// Review Focus 2: two identical coffees stay two lines.
m = matchLines([inc(0, "2026-11-03", 200, "A1"), inc(1, "2026-11-03", 200, "A2")], [st(10, "2026-11-03", 200, "A1"), st(11, "2026-11-03", 200, "A2")], 7);
check("match: twins keep apart", same([...m.update], [[0, 10], [1, 11]]));
m = matchLines([inc(0, "2026-11-03", 200, "B1"), inc(1, "2026-11-03", 200, "B2")], [st(10, "2026-11-03", 200, "A1")], 7);
check("match: second twin is new", same([...m.update], [[0, 10]]) && same(m.create, [1]));

m = matchLines([inc(0, "2026-11-03", 200, "K1")], [st(10, "2026-11-03", 200, null)], 7);
check("match: legacy line without a key", same([...m.update], [[0, 10]]));

m = matchLines([], [st(10, "2026-11-01", 50, "K1"), st(11, "2026-11-02", 60, "K2", { hasExpense: true }), st(12, "2026-11-02", 70, "K3", { notMine: true }), st(13, "2026-10-02", 80, "K4", { statementId: 6 })], 7);
check("match: only this statement's unsorted leftovers go", same(m.remove, [10]));

m = matchLines([inc(0, "2026-11-03", 200.004, "X")], [st(10, "2026-11-03", 200, null)], 7);
check("match: amounts compare in paise", m.update.get(0) === 10);
```

- [ ] **Step 2: Run** `npm run test:ledger`. Expected: `matchLines` not exported.
- [ ] **Step 3: Implement `matchLines`.**
- [ ] **Step 4: Run** `npm run test:ledger`. Expected: all `PASS`.
- [ ] **Step 5: Commit** `git commit -am "Ledger: match incoming rows to lines on file"`

---

### Task 4: Save a whole statement

**Files:**
- Create: `src/lib/statementLines.ts`
- Modify: `src/lib/statements/ledger.ts`, `tests/ledger/run.ts`, `src/lib/actions/statements.ts`

**Interfaces:**
- Consumes: `matchLines`, `LinePayload` (Tasks 2 and 3); `saveCardStatement`, `fileStatementShell`, `validateSaveInput` (`src/lib/cards.ts`); `saveLineage`, `validateLineage` (`src/lib/loans.ts`); `importKeyFor` (`src/lib/statementDuplicates.ts`).
- Produces:

```ts
// ledger.ts
export function validateStatementHeader(h: { bank: string; last4: string; period: string }): string | null;
// statementLines.ts
export async function saveLines(tx: Prisma.TransactionClient, ownerEmail: string, at: { cardId: string; statementId: number; bank: Bank; last4: string }, lines: LinePayload[]): Promise<{ created: number; updated: number; removed: number; alreadyOnFile: number }>;
// actions/statements.ts
export async function saveStatementAction(input: {
  card: { bank: Bank; last4: string; product: string | null; period: string };
  summary?: SaveStatementInput; lines: LinePayload[]; lineage?: LineagePayload; loans?: LoanSummaryPayload[];
}): Promise<{ ok: true; statementId: number; created: number; updated: number; removed: number; alreadyOnFile: number } | { ok: false; error: string }>;
```

`alreadyOnFile` counts matched lines whose `statementId` is a different statement. `LoanSummaryPayload` is defined in Task 6; until then the field is accepted and ignored.

- [ ] **Step 1: Write failing tests** (Review Focus 5)

```ts
check("header: needs four digits", validateStatementHeader({ bank: "hdfc", last4: "70", period: "2026-11" }) === "Enter the last four digits of the card.");
check("header: needs a month", validateStatementHeader({ bank: "hdfc", last4: "7043", period: "" }) === "Pick the statement month.");
check("header: unknown bank", validateStatementHeader({ bank: "sbi", last4: "7043", period: "2026-11" }) === "Unknown bank.");
check("header: ok", validateStatementHeader({ bank: "icici", last4: "2210", period: "2026-11" }) === null);
```

- [ ] **Step 2: Run** `npm run test:ledger`. Expected: fails.
- [ ] **Step 3: Implement `validateStatementHeader`** (banks: `hdfc`, `icici`, `unknown`).
- [ ] **Step 4: Implement `saveLines`.** Compute each row's key with `importKeyFor(ownerEmail, { bank, last4 }, { date, amount, item: description, occurrence })`. Load the card's lines as `StoredLine[]`, call `matchLines`, then: update matched lines in place with every `LinePayload` field and the new key, leaving `statementId`, `expenseId`, `linked` and `notMineFor` as they are; create the rest under `at.statementId`; delete `remove`. Validate each line the way `cleanRows` validates import rows (`cleanText(description, 200)`, `isValidDateISO`, `isValidAmount`, at most 500 lines, `REF_KEY`/`LOAN_KEY` patterns); an invalid line is an error for the whole save.
- [ ] **Step 5: Implement `saveStatementAction`.** Guard: `statementsEnabled()`, session, `validateStatementHeader`. One `prisma.$transaction` (`maxWait 10_000`, `timeout 120_000`): `saveCardStatement` when `summary` validates, else `fileStatementShell`; `saveLines`; `saveLineage` when `lineage` validates. `revalidatePath("/", "layout")`. No expenses are created and no notifications are sent.
- [ ] **Step 6: Verify** `npm run test:ledger && npx tsc --noEmit`. Expected: pass, no type errors.
- [ ] **Step 7: Commit** `git commit -am "Save a whole statement with all its lines"`

---

### Task 5: Sort rows: add, link, take back, Not mine

**Files:**
- Modify: `src/lib/statementLines.ts`, `src/lib/actions/statements.ts`, `src/lib/statements/ledger.ts`, `tests/ledger/run.ts`

**Interfaces:**
- Consumes: `createExpense`, `canonicalCategoriesFor` (`src/lib/expenses.ts`); `findImportDuplicates`; `recordPendingGst`; `notifyGroup`; `deleteExpensesAction` (`src/lib/actions/expenses.ts`).
- Produces:

```ts
// ledger.ts
export function cleanNotMineName(raw: string): string | null;   // trimmed, inner spaces collapsed, max 40; null when empty
// statementLines.ts
export async function listLedger(ownerEmail: string, by: { year: string } | { statementId: number }): Promise<LedgerLine[]>;
// actions/statements.ts
export async function addLinesAction(input: { lineIds: number[]; ctx: string; categories: Record<number, string>; force?: number[] }): Promise<{ ok: true; added: number; needsChoice: { lineId: number; existing: DuplicateView["existing"] }[] } | { ok: false; error: string }>;
export async function linkLineAction(lineId: number, expenseId: number): Promise<Result>;
export async function takeBackLineAction(lineId: number): Promise<Result>;
export async function markNotMineAction(lineIds: number[], name: string): Promise<Result>;
export async function clearNotMineAction(lineId: number): Promise<Result>;
```

Behaviour:
- `listLedger`: lines whose `ownerEmail` matches, by year of `date` or by statement, with the expense's group and `canEdit` (Personal and owned, or a group the owner is in now). Order `date desc, id desc`. `gstPending` is `untracedRefKey !== null`.
- `addLinesAction`: every line must be the caller's, not a credit, with no expense; a Not mine mark is cleared. Lines that `findImportDuplicates` reports as `likely` and that are not in `force` are returned in `needsChoice` and not added; the rest are created in one transaction with `statementId` and `importKey` set on the expense and `expenseId` set on the line. A line with `untracedRefKey` gets `recordPendingGst`. One `expense_added` notification per call when `ctx` is a group, worded as today.
- `linkLineAction`: the expense must be one the caller may edit and not already linked. Sets `line.expenseId`, `line.linked = true`, `expense.importKey`, `expense.statementId`. Touches nothing else on the expense.
- `takeBackLineAction`: when `line.linked`, clear the link and `linked` only. Otherwise require `canEdit` and delete through the same path `deleteExpensesAction` uses, so audit and group notification behave as a normal delete.
- `markNotMineAction`: lines must be the caller's, not credits, with no expense. `clearNotMineAction` sets `notMineFor` to null.

- [ ] **Step 1: Write failing tests**

```ts
check("not mine: trims and collapses", cleanNotMineName("  Dad   and  Mom ") === "Dad and Mom");
check("not mine: empty is refused", cleanNotMineName("   ") === null);
check("not mine: 40 at most", cleanNotMineName("x".repeat(60))!.length === 40);
```

- [ ] **Step 2: Run** `npm run test:ledger`. Expected: fails.
- [ ] **Step 3: Implement `cleanNotMineName`, `listLedger` and the five actions.** Refactor the row-creating loop of `importStatementAction` into a helper both it and `addLinesAction` call; `importStatementAction` itself stays until Task 7 removes its last caller.
- [ ] **Step 4: Verify** `npm run test:ledger && npm run test:duplicates && npx tsc --noEmit`. Expected: pass.
- [ ] **Step 5: Commit** `git commit -am "Sort statement lines: add, link, take back, not mine"`

---

### Task 6: Loans with names, and GST line names

**Files:**
- Modify: `src/lib/loans.ts`, `src/lib/statementLines.ts`, `src/lib/actions/cards.ts`, `src/lib/actions/statements.ts`, `src/lib/statements/ledger.ts`, `tests/ledger/run.ts`

**Interfaces:**
- Produces:

```ts
// ledger.ts
export interface LoanSummaryPayload { last4: string; type: string | null; bookedOn: string | null; amount: number | null; tenureMonths: number | null; ratePct: number | null; principalOutstanding: number | null; remainingMonths: number | null }
export function loanSummaryFor(loanLast4: string | null, summaries: LoanSummaryPayload[]): LoanSummaryPayload | null; // null when none or more than one share the digits
export function tenureFromInstalment(text: string | null): number | null;   // "3 of 12" -> 12
export interface LoanProgress { paidCount: number; tenure: number | null; monthly: number; paid: { principal: number; interest: number; gst: number; total: number }; endsOn: string | null; active: boolean }
export function loanProgress(instalments: { instalmentNo: number | null; date: string; principal: number; interest: number; gst: number | null; period: string }[], tenure: number | null, latestCardPeriod: string | null): LoanProgress;
// loans.ts
export async function upsertLoans(db: Db, ownerEmail: string, cardId: string | null, p: LineagePayload, summaries: LoanSummaryPayload[], tenures: Record<string, number>): Promise<void>;
export async function renameLoan(ownerEmail: string, loanKey: string, name: string): Promise<void>;
// LoanView gains: name, type, tenureMonths, principalOutstanding, progress: LoanProgress, and per instalment: status: LineStatus | null
// statementLines.ts
export async function renameTracedGstLines(db: Db, ownerEmail: string, refKeys: string[]): Promise<void>;
// actions/cards.ts
export async function renameLoanAction(loanKey: string, name: string): Promise<Result>;
```

Rules: `monthly` is the latest instalment's principal plus interest. `endsOn` is the first instalment's month plus `tenure - 1` months (from the earliest instalment on record and its number), null when tenure is unknown. `active` is true when the latest instalment's `period` equals `latestCardPeriod` and, when tenure is known, `paidCount < tenure` or that instalment is the last one billed this period. A loan name is `cleanText(name, 40)`, non-empty. `deleteLoan` also deletes the `loans` row.

- [ ] **Step 1: Write failing tests**

```ts
check("tenure: parsed", tenureFromInstalment("4 of 12") === 12 && tenureFromInstalment(null) === null && tenureFromInstalment("4") === null);
const s = (last4: string) => ({ last4, type: "Smart EMI", bookedOn: null, amount: 80000, tenureMonths: 12, ratePct: 15, principalOutstanding: 48200, remainingMonths: 8 });
check("summary: one match", loanSummaryFor("8470", [s("8470"), s("1193")])?.principalOutstanding === 48200);
check("summary: shared digits are skipped", loanSummaryFor("8470", [s("8470"), s("8470")]) === null);
const ins = [1, 2, 3, 4].map((n) => ({ instalmentNo: n, date: `2026-${String(7 + n).padStart(2, "0")}-05`, principal: 6000, interest: 900, gst: n < 4 ? 162 : null, period: `2026-${String(7 + n).padStart(2, "0")}` }));
const pr = loanProgress(ins, 12, "2026-11");
check("progress: counts and money", pr.paidCount === 4 && pr.monthly === 6900 && same(pr.paid, { principal: 24000, interest: 3600, gst: 486, total: 28086 }));
check("progress: ends", pr.endsOn === "2027-07" && pr.active);
check("progress: ended", !loanProgress(ins, 4, "2026-12").active);
check("progress: unknown tenure", loanProgress(ins, null, "2026-11").endsOn === null && loanProgress(ins, null, "2026-11").active);
```

- [ ] **Step 2: Run** `npm run test:ledger`. Expected: fails.
- [ ] **Step 3: Implement the pure functions, then the storage.** `saveStatementAction` passes `input.loans` and tenures (from each EMI line's `instalment` text, keyed by `loanKey`) to `upsertLoans` after `saveLineage`, and calls `renameTracedGstLines` with the instalments' `refKey`s: every line of the owner with that `untracedRefKey` takes `gstLineageName(instalment)` as its description and the key is cleared.
- [ ] **Step 4: Verify** `npm run test:ledger && npm run test:statements && npx tsc --noEmit`. Expected: pass.
- [ ] **Step 5: Commit** `git commit -am "Loans with names and progress; GST lines take their lineage name"`

---

### Task 7: Import screen becomes read, confirm, save

**Files:**
- Create: `src/app/(app)/statements/import/page.tsx`, `src/app/(app)/statements/ImportStatement.tsx`, `src/app/(app)/statements/parts.tsx`
- Delete: `src/app/(app)/statements/StatementImport.tsx`
- Modify: `src/lib/actions/statements.ts` (remove `importStatementAction` and `checkStatementDuplicatesAction` once unused)

**Interfaces:**
- Consumes: `saveStatementAction`, `rowToLine`, `validateStatementHeader`; `occurrences` (`src/lib/statements/duplicates.ts`); the reading code `StatementImport.tsx` uses today (file kinds, password prompt, `applyKeys`, `resolveLineage`, `lineagePayload`, `UnsupportedBankDialog`).
- Produces: route `/statements/import`. On success it navigates to `/statements?statement=<statementId>&status=notAdded`.

- [ ] **Step 1: Move `SummaryGrid`, `RowDetails`, `NewCategoryDialog`, `DuplicatesDialog` and `UnsupportedBankDialog` into `parts.tsx`** unchanged, exported.
- [ ] **Step 2: Write `ImportStatement.tsx`** with phases `pick | reading | confirm`. Keep the pick and reading phases of `StatementImport.tsx` as they are, including the anonymised-text box. The confirm phase shows: card and month (two inputs, last four digits and a month picker, shown only when the file gave none, validated with `validateStatementHeader`), `SummaryGrid` when there is a summary, three counts with totals (Spends, EMI, Credits), warnings, unread lines, missing earlier instalments, and one primary button "Save statement". No ticking, no destination, no category editing.
- [ ] **Step 3: Build the payload**: `lines = rows.map((r, i) => rowToLine(r, i, occ[i]))` with `occ = occurrences(...)`, `loans` from `parsed.loans` mapped to `LoanSummaryPayload` (skip entries with no `last4`), `lineage` as today.
- [ ] **Step 4: Write `import/page.tsx`**: `statementsEnabled()` else `notFound()`, `requireUser()`, pass `loanSalt` and `known` as `page.tsx` does today.
- [ ] **Step 5: Verify** `npx tsc --noEmit && npm run lint`. Then in the browser, with the dev server and the HDFC CSV fixture `tests/statements/fixtures/Sep2026_BilledStatements_7043_28-09-26.csv`: import it; expect the confirm screen with a non-zero Spends count; Save; expect a redirect to `/statements?statement=…`. Import the same file again; expect the result to report zero created.
- [ ] **Step 6: Commit** `git commit -am "Import: read, confirm, save the whole statement"`

---

### Task 8: `/statements` tabs and the Spends tab

**Files:**
- Modify: `src/app/(app)/statements/page.tsx`
- Create: `src/app/(app)/statements/Spends.tsx`

**Interfaces:**
- Consumes: `listLedger`, `listCards`, `getUserGroups`; `filterLines`, `groupByMonth`, `ledgerTotals`, `statusOf`, `canSelect`; the five actions of Task 5; `getAddSetupAction`; `Tabs` (`src/components/Tabs.tsx`); `RowDetails`, `NewCategoryDialog`, `DuplicatesDialog` from `parts.tsx`; `DateBadge`, `PendingFlagNote`.
- Produces: search params `tab=spends|emis|cards` (default `spends`), `year=YYYY` (default the current year, or the year of the newest line), `statement=<id>`, `status`, `card`.

- [ ] **Step 1: `page.tsx`**: load `listLedger(user.email, statement ? { statementId } : { year })`, the cards, the user's groups, and the years that have lines. Render a header with the title "Card statements" and a link button "Import statement" to `/statements/import`, then `Tabs` with Spends, EMIs, Cards & statements.
- [ ] **Step 2: `Spends.tsx`**, a client component. State: `LedgerFilter`, the ticked ids, per-line category edits, the open row. Layout as in the spec's sketch:
  - Card chips, year select (navigates, since it reloads data), month select, status chips (All, Personal, Groups menu listing the groups present in the data, Not mine, Not added), kind select, search.
  - Totals strip from `ledgerTotals(filtered)`: Charged, Personal, Groups, Not mine, Not added.
  - With `statement` set: a chip "Statement: HDFC ••7043, Nov 2026 ✕" that clears it, and year and month controls hidden.
  - With a year and no month: sections from `groupByMonth` with the month name and its `charged`.
  - Row: checkbox only when `canSelect`, date, description with tags (Intl, `EMI 4 of 12` plus the loan name, GST pending pill), category (editable select on Not-added rows), amount, status pill. Credits greyed with `+` before the amount.
  - Status pill: Personal and group pills link to `/g/personal` or `/g/<id>`; Not mine reads `Not mine · <name>`.
  - Open row: `RowDetails`, the statement it belongs to, and the action: Take back (added, `canEdit`), Clear mark (Not mine).
  - Bottom bar when anything is ticked: count and sum, destination select (Personal and groups), Add, Mark not mine. Mark not mine opens a small dialog with one text field and the names already used in the loaded lines as suggestions.
  - Add calls `addLinesAction`; when `needsChoice` is non-empty, show `DuplicatesDialog` with two choices per row, "Link to it" (`linkLineAction`) and "Add anyway" (call again with `force`).
  - Empty state for no statements: "No card statements yet. Import one to see every spend here."
- [ ] **Step 3: Verify** `npx tsc --noEmit && npm run lint`. In the browser after Task 7's import: tick two rows, add to Personal, expect both pills to read Personal and the Personal total to rise by their sum; mark one row Not mine as "Dad", expect `Not mine · Dad` and the Not added total to fall; Take back one, expect Not added again; pick a group, add a row, expect the group's page to list it. Check at 375px wide that rows wrap and the bar stays reachable.
- [ ] **Step 4: Commit** `git commit -am "Card statements: Spends tab"`

---

### Task 9: EMIs tab

**Files:**
- Create: `src/app/(app)/statements/Emis.tsx`
- Modify: `src/app/(app)/statements/page.tsx`
- Delete: `src/components/LoansPanel.tsx` (after moving its instalment table and Forget control)

**Interfaces:**
- Consumes: extended `listLoans`, `LoanProgress`, `renameLoanAction`, `deleteLoanAction`, `listLedger` lines of kind `emi` with `loanKey === null` for "Other EMI charges".

- [ ] **Step 1: `Emis.tsx`**: a header line "N active EMIs · ₹X a month" (sum of `monthly` over active loans). One block per loan, active first, ended ones collapsed under "Ended": name with a rename control (inline input, saves on Enter or blur through `renameLoanAction`), card, `loan ••last4`, type; "Instalment 4 of 12 · ends Jul 2027 · ₹6,900 a month" with the parts that are unknown left out; paid totals; outstanding when known; "GST pending on N"; the instalment table from `LoansPanel` with one more column, the status pill of the instalment's line; "Forget this loan" as today. Below, "Other EMI charges" lists EMI lines with no loan, when there are any.
- [ ] **Step 2: Verify** `npx tsc --noEmit && npm run lint`. In the browser with a statement that has EMI rows (`tests/statements/fixtures`, or `make-fixtures.cjs` output): the loan appears named `Loan ••<last4>`; rename it to "iPhone", reload, the name holds and the Spends tab's EMI rows show it.
- [ ] **Step 3: Commit** `git commit -am "Card statements: EMIs tab"`

---

### Task 10: Cards & statements tab, removals, and the old tab

**Files:**
- Move: `src/app/(app)/g/[ctx]/CardStatements.tsx` to `src/app/(app)/statements/CardsAndStatements.tsx`
- Modify: `src/lib/cards.ts`, `src/lib/statementLines.ts`, `src/app/(app)/g/[ctx]/SpaceView.tsx`, `src/app/(app)/g/[ctx]/page.tsx`, `src/lib/cardExport.ts`, `docs/statements/README.md`

**Interfaces:**
- Produces: `statementCounts(ownerEmail): Promise<Map<number, { rows: number; added: number; notMine: number; notAdded: number; partial: boolean }>>`, keyed by statement id. `partial` is true when every line of the statement has an expense and none has `parts` (a statement imported before lines were saved).

- [ ] **Step 1: Move the component.** Drop `LoansPanel` and `StatementExpenseRow` from it. Under each statement's figures show one line, "42 rows · 30 added · 2 not mine · 10 not added", linking to `/statements?statement=<id>`; when `partial`, add "Only the rows you added are here. Import the file again to see the rest."
- [ ] **Step 2: `listCards` stops loading expenses** (`CardStatementView.expenses` is removed); fix its users.
- [ ] **Step 3: Removals.** `RemovalPlan` gains `lines: number` (lines filed under the statements going). The dialog lists it. Lines go by cascade; no extra delete is needed. A line filed under a removed statement whose expense is kept (a group the owner has left) goes with the statement, as the expense's `statement_id` is cleared today.
- [ ] **Step 4: Retire the Personal tab.** Remove `"statements"` from `SpaceTab` and from `page.tsx`'s tab list and loaders; `/g/personal?tab=statements` redirects to `/statements?tab=cards`.
- [ ] **Step 5: `cardExport.ts`**: the export gains a sheet of the lines with their status, so "Export history" before a removal keeps Not added and Not mine rows too.
- [ ] **Step 6: Update `docs/statements/README.md`**: the privacy table (every row's date, cleaned description, amount, kind, part amounts and category is sent on save; a Not mine name is stored as typed), the pipeline's last line, the Storage table (`statement_lines`, `loans`), and the "Importing the same statement twice creates the rows twice. Not solved." edge case, which is now solved by line matching.
- [ ] **Step 7: Verify** `npm run test:ledger && npm run test:statements && npm run test:duplicates && npm run test:money && npx tsc --noEmit && npm run lint && npm run build`. Expected: all pass. In the browser: `/g/personal?tab=statements` lands on `/statements?tab=cards`; remove a statement and confirm its rows leave the Spends tab and its added expenses leave Personal.
- [ ] **Step 8: Commit** `git commit -am "Card statements: cards tab, removals, retire the Personal tab"`

---

## Self-review notes

- Spec coverage: goals 1 to 6 map to Tasks 4, 8, 2 and 8, 5 and 8, 6 and 9, 5 and 8. Older statements: Task 1 backfill, Task 10 note. Privacy doc: Task 10.
- Not covered on purpose: budgets, income and reminders have their own specs and plans.
