# Income by Month Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A month's income is the repeating regular amount, or that month's own regular amount, plus any extra income entered for the month. Savings use that total.

**Architecture:** `user_incomes` and its carry-forward rule stay as they are. A new table `income_entries` holds dated entries. Income for a month is computed on read by pure functions in `src/lib/incomeMath.ts`. The Profile page gets an Income section behind the existing eye button, and a skippable monthly question reuses the income popup's place.

**Tech Stack:** Next.js App Router, server actions, Prisma, Supabase Postgres, `tsx` test runs.

**Spec:** `docs/superpowers/specs/2026-12-02-income-by-month-design.md`

## Global Constraints

- Entry kinds, exactly: `regular`, `bonus`, `interest`, `gift`, `returns`, `other`.
- Labels, exactly: Regular (this month only), Bonus or award, Interest, Gift, Investment returns, Other.
- At most one `regular` entry per user and month. It replaces the carried-forward amount for that month only.
- Entry months are this month or earlier, back 24 months: `incomeMonthOptions(currentMonth)`.
- Note is optional, up to 60 characters.
- No screen other than the Profile revealed view may show an income amount, or let one be worked out exactly. The savings percent stays a whole number.
- With no entries, every savings figure equals today's.
- Existing names stay: `IncomeEntry` in `incomeMath.ts` is a change to the repeating amount. A dated entry is an `IncomeItem`.
- `user_email` columns hold the user id, like every other `*email` column.
- New tables get row level security on with no policies.
- The SQL file is not applied by any task. No task connects to a database. There is no `.env` here.
- No lint step: the repo has no ESLint config. Verify with `npm run test:money`, `npx tsc --noEmit`, `npm run build`.
- Follow `RULES.md` for on-screen wording: short plain sentences, no em-dashes.
- Commit trailer: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Rulings made while planning

- **A month's own regular amount may be 0.** The spec says amounts are positive. A month with no pay is real, and `user_incomes` already allows 0. Extras stay strictly positive. Cost if wrong: one validation line.
- **A new user is not asked about the month before they joined.** Onboarding stamps the last-asked month. Cost if wrong: one line removed.
- **"Change" with the same amount still clears later single-month amounts.** The form says it replaces them. Cost if wrong: a surprise only for someone who re-enters the same amount.
- **The Income section leaves the Personal information form.** `saveProfileAction` stops taking income. Regular income changes go through the existing `saveIncomeAction`.

## Review Focus

- **Extras only, no regular income.** Total is the extras. Savings show. The "Add your monthly income" banners and popup still appear.
- **Change regular income from month M.** `regular` entries for M and later are removed. Extras are untouched. Earlier months keep their own amounts.
- **Two tabs set the same month's regular amount.** One row results, never two.
- **Another user's entry id.** Edit and delete do nothing and report "not found".
- **The monthly question and the income popup.** Never on screen together. The question is asked once per month, whichever button is pressed.

## File Structure

| File | Responsibility |
|---|---|
| `db/2026_12_income_entries.sql` | New table and the last-asked column |
| `prisma/schema.prisma` | `IncomeItem` model, `extraIncomeAsked` on `AppUser` |
| `src/lib/incomeMath.ts` | Kinds, labels, month totals, the question rule |
| `src/lib/income.ts` | Read and write entries |
| `src/lib/actions/income.ts` | Entry actions, the question's answer |
| `src/lib/actions/profile.ts` | Reveal returns entries; profile save drops income |
| `src/app/(app)/profile/IncomeSection.tsx` | New. The Income section |
| `src/components/IncomeItemDialog.tsx` | New. Add or edit one entry |
| `src/components/IncomePrompt.tsx` | Adds `ExtraIncomePromptHost` |
| `tests/money/run.ts` | New checks |

---

### Task 1: Table and schema

**Files:**
- Create: `db/2026_12_income_entries.sql`
- Modify: `prisma/schema.prisma` (after `model UserIncome`, and inside `model AppUser`)

**Interfaces:**
- Produces: Prisma model `IncomeItem` (`prisma.incomeItem`) with fields `id`, `userEmail`, `month`, `kind`, `amount`, `note`, `createdAt`, `updatedAt`. `AppUser.extraIncomeAsked: string | null`.

- [ ] **Step 1: Write the SQL**

```sql
-- Income that came in during one month: that month's own regular amount, or
-- an extra such as interest or a gift. user_email holds the user id.
create table if not exists public.income_entries (
  id         serial primary key,
  user_email text not null,
  month      text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  kind       text not null check (kind in ('regular','bonus','interest','gift','returns','other')),
  amount     double precision not null check (amount >= 0 and (kind = 'regular' or amount > 0)),
  note       text check (note is null or char_length(note) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.income_entries enable row level security;
create index if not exists income_entries_user_month_idx on public.income_entries (user_email, month);
create unique index if not exists income_entries_regular_key on public.income_entries (user_email, month) where kind = 'regular';

-- The last month the "anything extra?" question was answered for, YYYY-MM.
alter table public.app_users add column if not exists extra_income_asked text;
```

- [ ] **Step 2: Add the Prisma model and column**

`IncomeItem` mapped to `income_entries` with `@@index([userEmail, month])`. Do not declare the partial unique index in Prisma; note it in a comment. `updatedAt` uses `@default(now()) @updatedAt`. Add `extraIncomeAsked String? @map("extra_income_asked")` to `AppUser` beside `incomePrompt`.

- [ ] **Step 3: Verify**

Run: `npx prisma generate && npx tsc --noEmit`
Expected: both exit 0.

- [ ] **Step 4: Commit** `Income entries: table and schema`

---

### Task 2: Month totals and the question rule

**Files:**
- Modify: `src/lib/incomeMath.ts`
- Test: `tests/money/run.ts`

**Interfaces:**
- Consumes: `incomeForMonth`, `incomeMonthOptions`, `IncomeEntry`, `IncomePrompt`, `round2` (all already in the file).
- Produces:

```ts
export const INCOME_KINDS = ["regular", "bonus", "interest", "gift", "returns", "other"] as const;
export type IncomeKind = (typeof INCOME_KINDS)[number];
export const INCOME_KIND_LABELS: Record<IncomeKind, string>;
export interface IncomeItem { id: number; month: string; kind: IncomeKind; amount: number; note: string | null }
export function regularForMonth(history: IncomeEntry[], items: IncomeItem[], month: string): number | null;
export function extrasForMonth(items: IncomeItem[], month: string): number;
export function totalForMonth(history: IncomeEntry[], items: IncomeItem[], month: string): number | null;
export function previousMonth(month: string): string;
export function extraIncomeQuestion(asked: string | null, hasIncome: boolean, prompt: IncomePrompt, currentMonth: string): string | null;
```

- [ ] **Step 1: Write the failing tests** (append before the final summary line)

```ts
const h2 = [{ month: "2026-02", amount: 50000 }, { month: "2026-07", amount: 60000 }];
const it = (id: number, month: string, kind: IncomeKind, amount: number): IncomeItem => ({ id, month, kind, amount, note: null });
const items = [it(1, "2026-06", "regular", 42000), it(2, "2026-06", "interest", 8400), it(3, "2026-06", "gift", 5000.5), it(4, "2026-08", "bonus", 10000)];
check("regular: the month's own", regularForMonth(h2, items, "2026-06") === 42000);
check("regular: own amount does not carry", regularForMonth(h2, items, "2026-07") === 60000);
check("regular: none at all", regularForMonth([], [], "2026-06") === null);
check("regular: own zero", regularForMonth(h2, [it(9, "2026-05", "regular", 0)], "2026-05") === 0);
check("extras: sum", extrasForMonth(items, "2026-06") === 13400.5);
check("extras: none", extrasForMonth(items, "2026-07") === 0);
check("total: regular plus extras", totalForMonth(h2, items, "2026-06") === 55400.5);
check("total: extras only", totalForMonth([], [it(1, "2026-06", "gift", 5000)], "2026-06") === 5000);
check("total: nothing", totalForMonth([], [], "2026-06") === null);
check("total: no entries equals today", ["2026-01", "2026-06", "2026-07", "2027-01"].every((m) => totalForMonth(h2, [], m) === incomeForMonth(h2, m)));
check("labels: all kinds", INCOME_KINDS.every((k) => INCOME_KIND_LABELS[k].length > 0) && INCOME_KIND_LABELS.regular === "Regular (this month only)");
check("previous month: year edge", previousMonth("2027-01") === "2026-12");
check("question: due", extraIncomeQuestion("2026-10", true, "none", "2026-12") === "2026-11");
check("question: never asked", extraIncomeQuestion(null, true, "none", "2026-12") === "2026-11");
check("question: already asked", extraIncomeQuestion("2026-11", true, "none", "2026-12") === null);
check("question: no income", extraIncomeQuestion(null, false, "none", "2026-12") === null);
check("question: popup showing", extraIncomeQuestion(null, true, "popup", "2026-12") === null);
```

- [ ] **Step 2: Run** `npm run test:money`. Expected: fails to compile, names not exported.

- [ ] **Step 3: Implement**

- `regularForMonth`: the month's `regular` item amount if one exists, else `incomeForMonth(history, month)`.
- `extrasForMonth`: `round2` sum of non-regular items in the month.
- `totalForMonth`: null only when regular is null and there are no extras in the month; otherwise `round2((regular ?? 0) + extras)`.
- `previousMonth`: `incomeMonthOptions(month, 1)[1]`.
- `extraIncomeQuestion`: returns `previousMonth(currentMonth)` when `hasIncome`, `prompt === "none"`, and `asked` is null or earlier than that month. Else null.

- [ ] **Step 4: Run** `npm run test:money`. Expected: every line PASS, "all passed".

- [ ] **Step 5: Commit** `Income: month totals and the monthly question rule`

---

### Task 3: Storage and actions

**Files:**
- Modify: `src/lib/income.ts`, `src/lib/actions/income.ts`, `src/lib/actions/profile.ts`

**Interfaces:**
- Consumes: Task 1 model, Task 2 types.
- Produces, in `src/lib/income.ts`:

```ts
export async function getIncomeItems(email: string): Promise<IncomeItem[]>;            // month asc, id asc
export async function addIncomeItem(email: string, input: IncomeItemInput): Promise<void>;
export async function updateIncomeItem(email: string, id: number, input: IncomeItemInput): Promise<boolean>; // false: not found
export async function deleteIncomeItem(email: string, id: number): Promise<boolean>;
export async function setExtraIncomeAsked(email: string, month: string): Promise<void>;
export interface IncomeItemInput { month: string; kind: IncomeKind; amount: number; note: string | null }
```

- Produces, in `src/lib/actions/income.ts` (all return `{ ok: boolean; error?: string }`):

```ts
export async function addIncomeItemAction(input: { month: string; kind: string; amount: string; note?: string }): Promise<Result>;
export async function updateIncomeItemAction(id: number, input: { month: string; kind: string; amount: string; note?: string }): Promise<Result>;
export async function deleteIncomeItemAction(id: number): Promise<Result>;
export async function answerExtraIncomeAction(month: string): Promise<Result>;
```

- Produces, in `src/lib/actions/profile.ts`: `revealIncomeAction` returns `{ ok: true; income: number | null; history: IncomeEntry[]; items: IncomeItem[] }`.

- [ ] **Step 1: Storage**

- `addIncomeItem` with `kind === "regular"`: in one transaction, delete that user's `regular` rows for the month, then create. Other kinds: create.
- `updateIncomeItem` and `deleteIncomeItem` filter by `id` and `userEmail` (`updateMany` / `deleteMany`) and return whether a row changed. `updateIncomeItem` on an extra that is being changed to `regular` goes through the same delete-then-create transaction.
- `setMonthlyIncome`: add `prisma.incomeItem.deleteMany({ where: { userEmail: email, kind: "regular", month: { gte: fromMonth } } })` to its transaction. Its early return also requires that no such rows exist.
- `completeOnboardingAction` path: after a first income is set, call `setExtraIncomeAsked(email, previousMonth(monthKey(new Date())))`.

- [ ] **Step 2: Actions**

One shared validator in `actions/income.ts`:
- `month`: `isValidMonth`, and in `incomeMonthOptions(monthKey(new Date()))`. Error: "Pick this month or an earlier one."
- `kind`: in `INCOME_KINDS`. Error: "Pick a type of income."
- `amount`: `parseMoney`; must be above 0 unless kind is `regular`. Error: "Enter an amount like 5000 or 5000.50."
- `note`: `cleanText(note, 60) || null`.

Every action checks the session, calls storage, then `revalidatePath("/", "layout")`. "Not found" error text: "That entry no longer exists." `answerExtraIncomeAction` accepts only `previousMonth(monthKey(new Date()))`.

- [ ] **Step 3: Reveal** returns `items` from `getIncomeItems`. Leave `saveProfileAction` unchanged in this task.

- [ ] **Step 4: Verify** `npx tsc --noEmit` and `npm run test:money`. Expected: exit 0, all passed.

- [ ] **Step 5: Commit** `Income entries: storage and actions`

---

### Task 4: Savings use the total

**Files:**
- Modify: `src/lib/incomeMath.ts` (`savingsByMonth`), `src/app/(app)/page.tsx`, `src/app/(app)/g/[ctx]/page.tsx`, `src/app/api/ctx-version/route.ts`
- Test: `tests/money/run.ts`

**Interfaces:**
- Consumes: `getIncomeItems`, `totalForMonth`.
- Produces: `savingsByMonth(history, items, personal, groupShares, months)`. The new `items: IncomeItem[]` is the second parameter.

- [ ] **Step 1: Write the failing tests**

```ts
const spentRows = [{ date: "2026-06-10", amount: 20000 }];
const shares = { "2026-06": 5000 };
check("savings: no entries, as today", same(savingsByMonth(h2, [], spentRows, shares, ["2026-06", "2026-07"]), { "2026-06": 50, "2026-07": 100 }));
check("savings: with entries", same(savingsByMonth(h2, items, spentRows, shares, ["2026-06", "2026-07"]), { "2026-06": 55, "2026-07": 100 }));
check("savings: extras only", same(savingsByMonth([], [it(1, "2026-06", "gift", 5000)], spentRows, shares, ["2026-06", "2026-07"]), { "2026-06": -400 }));
```

- [ ] **Step 2: Run** `npm run test:money`. Expected: compile failure on the argument count.

- [ ] **Step 3: Implement**

- `savingsByMonth` uses `totalForMonth(history, items, m)`.
- Home page: add `getIncomeItems(user.email)` to its `Promise.all`; pass `totalForMonth(incomeHistory, items, thisMonth)` to `monthFinance`. `incomeSet` stays `incomeHistory.length > 0`.
- Personal page: add `getIncomeItems` beside `getIncomeHistory`; pass items to `savingsByMonth`. `incomeSet` unchanged.
- `ctx-version`: for Personal, also read `prisma.incomeItem.aggregate` `_max.updatedAt` and `_count`, and add both to the version string, so adding, editing or deleting an entry refreshes an open Personal page.

- [ ] **Step 4: Verify** `npm run test:money`, `npx tsc --noEmit`. Expected: all passed, exit 0.

- [ ] **Step 5: Commit** `Savings use regular plus extra income`

---

### Task 5: Profile Income section

**Files:**
- Create: `src/app/(app)/profile/IncomeSection.tsx`, `src/components/IncomeItemDialog.tsx`
- Modify: `src/app/(app)/profile/ProfileForm.tsx`, `src/app/(app)/profile/page.tsx`, `src/lib/actions/profile.ts`

**Interfaces:**
- Consumes: `revealIncomeAction`, `saveIncomeAction(amount, fromMonth?)`, the Task 3 entry actions, `regularForMonth`, `extrasForMonth`, `totalForMonth`, `INCOME_KIND_LABELS`, `incomeMonthOptions`, `MonthSelect`, `monthLabel`, `isMoneyInput`, `Modal`.
- Produces:

```ts
// IncomeSection.tsx
export function IncomeSection(props: { hasRegular: boolean; canReveal: boolean; currentMonth: string }): JSX.Element;
// IncomeItemDialog.tsx
export function IncomeItemDialog(props: {
  months: string[];            // allowed months, newest first
  initial: { id?: number; month: string; kind: IncomeKind; amount: string; note: string };
  lockKind?: boolean;          // "Set for this month only" opens it locked to regular
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element;
```

- `saveProfileAction(firstName, lastName)`: income parameters removed.

- [ ] **Step 1: Move income out of `ProfileForm`**

Delete the "Monthly income" field, its state, the reveal code and the `hasIncome` and `currentMonth` props. `saveProfileAction` keeps only the name logic. The "Add your monthly income" info alert moves to `IncomeSection`.

- [ ] **Step 2: Build `IncomeSection`**

A `card` section titled "Income" with the eye button, following the layout in the spec.

- Masked: `₹ ••••••` and the eye button. Nothing else. The eye button shows only when `canReveal`.
- Revealed: calls `revealIncomeAction` and keeps `{ history, items }` in state. Hiding clears that state.
- Row 1: "Regular income", the current repeating amount, "a month", a Change button, and "from <month>" for the latest change. Change opens an inline form: amount, "Apply from" `MonthSelect`, and the line "Replaces any later changes, including amounts set for single months." It saves through `saveIncomeAction`.
- Month stepper: previous and next buttons around the month label, limited to `incomeMonthOptions(currentMonth)`.
- Month rows: Regular with `regularForMonth`, and "Set for this month only" (or "Edit" and "Use regular amount" when the month has its own). Then each extra: label, note, amount, edit. Then Total from `totalForMonth`. Then "Add income".
- "Use regular amount" calls `deleteIncomeItemAction` on the month's `regular` entry.
- After any save or delete: re-run `revealIncomeAction`, then `router.refresh()`. The section stays revealed.
- Not `hasRegular`: show the info alert "Add your monthly income to see what you save each month on your Personal page." with the existing `AddIncomeButton`.
- When not `canReveal` and not `hasRegular`, "Add income" is still offered, without revealing anything.

- [ ] **Step 3: Build `IncomeItemDialog`**

A `Modal` form like `IncomeDialog`: type select (labels from `INCOME_KIND_LABELS`, `regular` listed only when `lockKind`), amount (`isMoneyInput`), month `MonthSelect`, note input with `maxLength={60}`. Editing shows a Delete button that asks once before deleting. Add calls `addIncomeItemAction`; edit calls `updateIncomeItemAction`. Server errors show in an `alert-error`.

- [ ] **Step 4: Profile page**

Load `getIncomeHistory` and `getIncomeItems`. Pass `hasRegular = history.length > 0` and `canReveal = hasRegular || items.length > 0`. No amount is passed to the client. Render `IncomeSection` between `ProfileForm` and Appearance.

- [ ] **Step 5: Verify** `npx tsc --noEmit`, `npm run build`. Expected: exit 0. Then read the built page's props: only booleans and the month reach `IncomeSection`.

- [ ] **Step 6: Commit** `Profile: income section with monthly entries`

---

### Task 6: The monthly question

**Files:**
- Modify: `src/app/(app)/layout.tsx`, `src/components/IncomePrompt.tsx`

**Interfaces:**
- Consumes: `extraIncomeQuestion`, `getIncomeItems`, `answerExtraIncomeAction`, `IncomeItemDialog`, `incomeMonthOptions`, `monthLabel`.
- Produces: `export function ExtraIncomePromptHost(props: { month: string; currentMonth: string }): JSX.Element | null` in `IncomePrompt.tsx`.

- [ ] **Step 1: Layout**

Add `getIncomeItems(user.email)` to the `Promise.all`. Compute `extraMonth = extraIncomeQuestion(user.appUser.extraIncomeAsked, incomeHistory.length > 0 || items.length > 0, incomePrompt, monthKey(new Date()))`. Render `<ExtraIncomePromptHost month={extraMonth} currentMonth={...} />` when it is not null. It sits where `IncomePromptHost` sits; the rule guarantees only one of them renders.

- [ ] **Step 2: Host**

A `Modal` with the title "Anything extra come in during <Month>?", one line of muted text ("Interest, a bonus, a gift or returns you booked."), and two buttons: Add income, Skip.

- Skip, Esc and the back gesture call `answerExtraIncomeAction(month)`, then close.
- Add income opens `IncomeItemDialog` with `initial.month = month` and kind `interest`. On save it calls `answerExtraIncomeAction(month)`, refreshes and closes. Cancelling the dialog returns to the question without answering.
- No amount is shown anywhere in this flow.

- [ ] **Step 3: Verify** `npm run test:money`, `npx tsc --noEmit`, `npm run build`. Expected: all passed, exit 0.

- [ ] **Step 4: Commit** `Monthly question about extra income`

---

## After the last task

- The SQL in `db/2026_12_income_entries.sql` must be applied to the database before this code is deployed. That is the owner's call.
- Nothing here is checked in a browser or against Postgres. Say so in the hand-over.
