// Unit checks for split and savings math (no database). Run with
// `npm run test:money`.
import { computeNets, paidFor, parseShares, payersOf, shareFor, simplifyDebts } from "../../src/lib/settlementMath";
import { ALL_MONTHS, monthGrid, monthsThrough, pickerLabel, pickerYearOf, pickerYears } from "../../src/lib/monthGrid";
import {
  INCOME_KINDS,
  INCOME_KIND_LABELS,
  REMIND_LATER_MS,
  extraIncomeQuestion,
  extrasForMonth,
  incomeForMonth,
  incomeMonthOptions,
  incomePromptFor,
  monthFinance,
  pinZeroBefore,
  previousMonth,
  regularForMonth,
  SAVINGS_FLOOR,
  savingsByMonth,
  savingsPercent,
  totalForMonth,
  type IncomeItem,
  type IncomeKind,
} from "../../src/lib/incomeMath";

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " | " + detail : ""}`);
  if (!ok) failures++;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Unequal split: A pays 900 split 100/300/500; B pays 300 split equally;
// C pays 50 that is all A's.
const rows = [
  { payer: "a", split: "custom", amount: 900, shares: { a: 100, b: 300, c: 500 } },
  { payer: "b", split: "equal", amount: 300 },
  { payer: "c", split: "a", amount: 50 },
];
const nets = computeNets(rows, ["a", "b", "c"]);
check("nets", same(nets.map((n) => n.net), [650, -100, -550]), JSON.stringify(nets));
check(
  "transfers",
  same(simplifyDebts(nets), [
    { from: "c", to: "a", amount: 550 },
    { from: "b", to: "a", amount: 100 },
  ]),
);
check("share: custom", shareFor(rows[0], "c", 3) === 500);
check("share: custom, not listed", shareFor(rows[0], "d", 3) === 0);
check("share: equal", shareFor(rows[1], "a", 3) === 100);
check("share: one person", shareFor(rows[2], "a", 3) === 50 && shareFor(rows[2], "c", 3) === 0);
check("parseShares drops junk", same(parseShares({ a: 5, b: "x", c: -1, d: 0 }), { a: 5, d: 0 }));
check("parseShares rejects non-objects", parseShares([1]) === null && parseShares(null) === null);

// Several payers: A and B put in 600 + 300 for a 900 dinner split equally
// three ways; C paid nothing. Each owes 300, so A is up 300, B even, C down 300.
const multi = { payer: "multiple", payers: { a: 600, b: 300 }, split: "equal", amount: 900 };
check("paidFor: several payers", paidFor(multi, "a") === 600 && paidFor(multi, "b") === 300 && paidFor(multi, "c") === 0);
check("paidFor: single payer", paidFor(rows[1], "b") === 300 && paidFor(rows[1], "a") === 0);
check("payersOf: several", same(payersOf(multi), ["a", "b"]));
check("payersOf: single", same(payersOf(rows[2]), ["c"]));
check("payersOf: largest first", same(payersOf({ ...multi, payers: { b: 300, a: 600 } }), ["a", "b"]));
check("payersOf: zero amounts dropped", same(payersOf({ ...multi, payers: { a: 900, b: 0 } }), ["a"]));
const multiNets = computeNets([multi], ["a", "b", "c"]);
check("nets: several payers", same(multiNets.map((n) => n.net), [300, 0, -300]), JSON.stringify(multiNets));
check("transfers: several payers", same(simplifyDebts(multiNets), [{ from: "c", to: "a", amount: 300 }]));
// Unequal split and several payers on the same row.
const both = { payer: "multiple", payers: { a: 500, c: 400 }, split: "custom", amount: 900, shares: { a: 100, b: 300, c: 500 } };
check("nets: several payers + unequal split", same(computeNets([both], ["a", "b", "c"]).map((n) => n.net), [400, -300, -100]));

// Income: first entry covers earlier months; later entries apply forward only.
const history = [
  { month: "2026-03", amount: 50000 },
  { month: "2026-07", amount: 60000 },
];
check("income: none set", incomeForMonth([], "2026-05") === null);
check("income: before first", incomeForMonth(history, "2026-01") === 50000);
check("income: between", incomeForMonth(history, "2026-06") === 50000);
check("income: from change", incomeForMonth(history, "2026-07") === 60000);
check("income: after", incomeForMonth(history, "2027-01") === 60000);
check(
  "savings",
  same(monthFinance(60000, 1000.1, 200.2), {
    income: 60000,
    personal: 1000.1,
    groups: 200.2,
    spent: 1200.3,
    savings: 58799.7,
  }),
);
check("overspent", monthFinance(100, 150, 0).savings === -50);
check("no income, no savings", monthFinance(null, 150, 0).savings === null);

// Income prompt: onboarding for new users, skippable popup for existing ones.
const now = new Date("2026-09-27T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const user = (incomePrompt: string | null, at: Date | null = null, signIn: Date | null = null) => ({
  incomePrompt,
  incomePromptAt: at,
  lastSignInAt: signIn,
});
check("prompt: has income", incomePromptFor(user("onboarding"), true, now) === "none");
check("prompt: new user", incomePromptFor(user("onboarding"), false, now) === "onboarding");
check("prompt: existing, not asked", incomePromptFor(user(null), false, now) === "popup");
check("prompt: skipped", incomePromptFor(user("skipped", ago(1e10)), false, now) === "none");
check("prompt: later, same session", incomePromptFor(user("later", ago(60_000), ago(3_600_000)), false, now) === "none");
check("prompt: later, signed in again", incomePromptFor(user("later", ago(3_600_000), ago(60_000)), false, now) === "popup");
check("prompt: later, a day on", incomePromptFor(user("later", ago(REMIND_LATER_MS), null), false, now) === "popup");
const opts = incomeMonthOptions("2026-02", 3);
check("month options", same(opts, ["2026-02", "2026-01", "2025-12", "2025-11"]), opts.join(","));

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

const spentRows = [{ date: "2026-06-10", amount: 20000 }];
const shares = { "2026-06": 5000 };
check("savings: no entries, as today", same(savingsByMonth(h2, [], spentRows, shares, ["2026-06", "2026-07"]), { "2026-06": 50, "2026-07": 100 }));
check("savings: with entries", same(savingsByMonth(h2, items, spentRows, shares, ["2026-06", "2026-07"]), { "2026-06": 55, "2026-07": 100 }));
check("savings: extras only", same(savingsByMonth([], [it(1, "2026-06", "gift", 5000)], spentRows, shares, ["2026-06", "2026-07"]), { "2026-06": -400 }));

// Overspending is floored so a small income can't be worked back out.
check("savings floor: tiny income", savingsPercent(840, 30000) === -999 && SAVINGS_FLOOR === -999);
check("savings floor: exactly at floor", savingsPercent(1000, 10990) === -999);
check("savings floor: just above", savingsPercent(1000, 10980) === -998);
check("savings floor: ordinary unchanged", savingsPercent(50000, 25000) === 50);

// A first regular income must not change months that only had extras.
const gift = it(5, "2026-05", "gift", 5000);
check("pin zero: earlier entry", pinZeroBefore([], [gift], "2026-09") === "2026-08");
check("pin zero: entry only in from month", pinZeroBefore([], [it(6, "2026-09", "bonus", 1000)], "2026-09") === null);
check("pin zero: no entries", pinZeroBefore([], [], "2026-09") === null);
check("pin zero: history exists", pinZeroBefore(h2, [gift], "2026-09") === null);
check(
  "pin zero: earlier month keeps extras alone",
  totalForMonth([{ month: "2026-08", amount: 0 }, { month: "2026-09", amount: 70000 }], [gift], "2026-05") === 5000,
);

// Calendar month picker: a year's twelve months, only the allowed ones pickable.
const allowed = incomeMonthOptions("2026-02", 3); // 2026-02 back to 2025-11
check("picker: years oldest first", same(pickerYears(allowed), [2025, 2026]));
const g25 = monthGrid(2025, allowed);
check("picker: twelve months", g25.length === 12 && g25[0].month === "2025-01" && g25[11].month === "2025-12" && g25[10].label === "Nov");
check("picker: only allowed months", same(g25.filter((c) => c.enabled).map((c) => c.month), ["2025-11", "2025-12"]));
check("picker: future month not pickable", monthGrid(2026, allowed).find((c) => c.month === "2026-03")?.enabled === false);
check("picker: no months", same(pickerYears([]), []));
check("picker: extra years join the range", same(pickerYears(allowed, ["2023", "2026"]), [2023, 2025, 2026]));
check("picker label: a month", pickerLabel("2026-11", {}) === "Nov 2026");
check("picker label: all months", pickerLabel(ALL_MONTHS, { allLabel: "All months" }) === "All months");
check("picker label: a whole year", pickerLabel("2026", {}) === "All of 2026");
check("picker label: nothing picked", pickerLabel("", { placeholder: "Pick a month" }) === "Pick a month");
check("picker year: of a month, of a year, else the latest", pickerYearOf("2025-03", [2025, 2026]) === 2025 && pickerYearOf("2024", [2025]) === 2024 && pickerYearOf(ALL_MONTHS, [2025, 2026]) === 2026);
check("months through: whole years up to this month", same(monthsThrough(["2025", "2026"], "2026-02"), ["2026-02", "2026-01", ...Array.from({ length: 12 }, (_, i) => `2025-${String(12 - i).padStart(2, "0")}`)]));

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
