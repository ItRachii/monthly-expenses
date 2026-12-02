// Unit checks for the card budget and load review (no database). Run with
// `npm run test:review`.
import {
  budgetFor,
  budgetVerdict,
  budgetWords,
  limitWords,
  verdictWords,
  dueReminderText,
  dueToRemind,
  emiLoad,
  indiaDate,
  limitVerdict,
  partsOf,
  rowsKeptFor,
  spentOf,
  type DueCandidate,
  type ReviewLine,
} from "../../src/lib/cardReview";
import { cronAuthorized } from "../../src/lib/cronAuth";

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " | " + detail : ""}`);
  if (!ok) failures++;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Spent: credits and Not mine are left out.
const L = (amount: number, status: ReviewLine["status"], credit = false, category = "Food"): ReviewLine => ({ statementId: 1, amount, credit, kind: "domestic", status, category });
const parts = partsOf([L(100, "personal"), L(50, "group"), L(30, "notMine"), L(20, "notAdded"), L(999, "personal", true)]);
check("parts: credits left out", same(parts, { personal: 100, groups: 50, notMine: 30, notAdded: 20 }), JSON.stringify(parts));
check("spent: Not mine left out", spentOf(parts) === 170);
check("parts: paise add up", spentOf(partsOf([L(0.1, "personal"), L(0.2, "notAdded")])) === 0.3);

// Budget carry-forward.
const b = [{ effectivePeriod: "2026-09", amount: 40000 }, { effectivePeriod: "2026-11", amount: 50000 }];
check("budget: first covers earlier", budgetFor(b, "2026-05") === 40000);
check("budget: carried forward", budgetFor(b, "2026-10") === 40000);
check("budget: from its period", budgetFor(b, "2026-11") === 50000 && budgetFor(b, "2027-02") === 50000);
check("budget: none", budgetFor([], "2026-11") === null);

// Against budget: under 80 on track, 80 to 100 close, above over.
check("verdict: no budget", budgetVerdict(1000, null).kind === "none");
check("verdict: just under 80", budgetVerdict(31999, 40000).kind === "onTrack");
check("verdict: 80 is close", budgetVerdict(32000, 40000).kind === "close");
check("verdict: 100 is close", budgetVerdict(40000, 40000).kind === "close");
check("verdict: over", same(budgetVerdict(44970, 40000), { kind: "over", by: 4970, pct: 112 }), JSON.stringify(budgetVerdict(44970, 40000)));

// Limit used: above 30 heavy, above 50 very heavy.
check("limit: missing", limitVerdict(null, 150000).kind === "na" && limitVerdict(52300, null).kind === "na" && limitVerdict(52300, 0).kind === "na");
check("limit: 30 is ok", same(limitVerdict(45000, 150000), { kind: "ok", pct: 30 }));
check("limit: above 30 heavy", same(limitVerdict(52300, 150000), { kind: "heavy", pct: 35 }));
check("limit: 50 is heavy", limitVerdict(75000, 150000).kind === "heavy");
check("limit: above 50 very heavy", limitVerdict(76000, 150000).kind === "veryHeavy");
check("limit: negative due is 0", same(limitVerdict(-500, 150000), { kind: "ok", pct: 0 }));

// EMI load against regular income, whole percent, capped at 100.
check("emi: with income", same(emiLoad([8000, 3450], 120000), { monthly: 11450, pct: 10, over100: false, heavy: false }));
check("emi: heavy above 30", emiLoad([37000], 120000).heavy === true && emiLoad([36000], 120000).heavy === false);
check("emi: no income", same(emiLoad([11450], null), { monthly: 11450, pct: null, over100: false, heavy: false }));
check("emi: zero income", emiLoad([11450], 0).pct === null);
check("emi: capped", same(emiLoad([150000], 100000), { monthly: 150000, pct: 100, over100: true, heavy: true }));
check("emi: no loans", same(emiLoad([], 120000), { monthly: 0, pct: 0, over100: false, heavy: false }));

// Dates in India.
check("india date: just before 18:30 UTC", indiaDate(new Date("2026-12-01T18:29:00Z")) === "2026-12-01");
check("india date: after 18:30 UTC", indiaDate(new Date("2026-12-01T18:31:00Z")) === "2026-12-02");

// Which statements get a reminder.
const S = (statementId: number, cardId: string, period: string, dueDate: string | null, totalDue: number | null): DueCandidate => ({ statementId, cardId, period, dueDate, totalDue });
const st = [S(1, "a", "2026-10", "2026-11-02", 9000), S(2, "a", "2026-11", "2026-12-02", 52300), S(3, "b", "2026-11", "2026-12-05", 0), S(4, "c", "2026-11", null, 100)];
const ids = (today: string, sent = new Set<number>()) => dueToRemind(st, sent, today).map((s) => s.statementId);
check("due: three days before", same(ids("2026-11-29"), [2]));
check("due: before the window", ids("2026-11-28").length === 0);
check("due: on the day", same(ids("2026-12-02"), [2]));
check("due: after, never", ids("2026-12-03").length === 0);
check("due: sent once", ids("2026-12-01", new Set([2])).length === 0);
check("due: only the latest per card", ids("2026-11-01").length === 0);
check("due: zero total and no date left out", ids("2026-12-04").length === 0);
check("due: window across a month end", same(dueToRemind([S(9, "d", "2027-02", "2027-03-01", 10)], new Set(), "2027-02-26").map((s) => s.statementId), [9]));
check("due: text", dueReminderText("HDFC Bank", "7043", 52300, "2026-12-02") === "HDFC ••7043: ₹52,300 due on 2 Dec", dueReminderText("HDFC Bank", "7043", 52300, "2026-12-02"));
check("due: text with paise", dueReminderText("ICICI Bank", "2210", 1234.5, "2027-01-15") === "ICICI ••2210: ₹1,234.50 due on 15 Jan");

// The words a statement line carries on Cards & statements.
check("words: budget", budgetWords(budgetVerdict(44970, 40000)) === "Over by ₹4,970.00" && budgetWords(budgetVerdict(32000, 40000)) === "Close" && budgetWords(budgetVerdict(1, 40000)) === "On track" && budgetWords({ kind: "none" }) === null);
check("words: limit", limitWords(limitVerdict(76000, 150000)) === "Very heavy" && limitWords(limitVerdict(52300, 150000)) === "Heavy" && limitWords(limitVerdict(1, 150000)) === null && limitWords({ kind: "na" }) === null);
check("words: joined", verdictWords(budgetVerdict(44970, 40000), limitVerdict(52300, 150000)) === "Over by ₹4,970.00 · Heavy");
check("words: limit only", verdictWords({ kind: "none" }, limitVerdict(76000, 150000)) === "Very heavy");
check("words: nothing to say", verdictWords({ kind: "none" }, { kind: "na" }) === null);

// Whether a statement's saved rows are its whole bill.
check("rows kept: every row on file", rowsKeptFor({ partial: false }, 52300) === true);
check("rows kept: only added rows on file", rowsKeptFor({ partial: true }, 52300) === false);
check("rows kept: no rows, but the bill had charges", rowsKeptFor(undefined, 52300) === false);
check("rows kept: no rows and nothing charged", rowsKeptFor(undefined, 0) === true);

// The daily job only runs for Vercel's cron, which sends the secret.
check("cron: right secret", cronAuthorized("Bearer s3cret-value", "s3cret-value") === true);
check("cron: no header", cronAuthorized(null, "s3cret-value") === false);
check("cron: wrong secret", cronAuthorized("Bearer s3cret-valuX", "s3cret-value") === false);
check("cron: other length", cronAuthorized("Bearer s3cret", "s3cret-value") === false);
check("cron: no scheme", cronAuthorized("s3cret-value", "s3cret-value") === false);
check("cron: secret not set", cronAuthorized("Bearer ", undefined) === false && cronAuthorized("Bearer ", "") === false);

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
