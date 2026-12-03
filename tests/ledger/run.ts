// Unit checks for the card spends ledger (no database). Run with `npm run test:ledger`.
import { canSelect, cleanNotMineName, feesByLoan, loanStartDate, type FeeCharge, loanBarFraction, sharedStatus, countStatementLines, filterLines, ledgerTotals, loanProgress, loanSummaryFor, matchLines, rowToLine, statementCountsText, statusOf, tenureFromInstalment, validateStatementHeader, type LedgerFilter, type LedgerLine, type StoredLine } from "../../src/lib/statements/ledger";
import type { StatementRow } from "../../src/lib/statements/types";

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " | " + detail : ""}`);
  if (!ok) failures++;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const line = (over: Partial<LedgerLine>): LedgerLine => ({
  position: 0, kind: "domestic", date: "2026-11-10", description: "SOME SHOP", amount: 100, credit: false,
  parts: [{ kind: "base", label: "Purchase", amount: 100 }], foreign: null, instalment: null,
  loanKey: null, loanLast4: null, instalmentNo: null, category: "Shopping",
  id: 1, statementId: 1, cardId: "c1", period: "2026-11", gstPending: false,
  expense: null, linked: false, notMineFor: null,
  ...over,
});
const ALL: LedgerFilter = { cardId: null, month: null, status: "all", kind: "all", search: "" };

const base: StatementRow = {
  id: "r1", kind: "domestic", date: "2026-11-10", description: "SOME SHOP", total: 100, credit: false,
  parts: [{ kind: "base", label: "Purchase", amount: 100 }], foreign: null, installment: null, loan: null,
  gstFor: null, untraced: false, taxRef: null, taxRefKey: null, category: "Shopping", page: 1,
};
const emiRow: StatementRow = {
  ...base, kind: "emi", installment: "4 of 12", total: 1000,
  loan: { token: null, key: "l_abcdefghijklmnop", last4: "8470", instalmentNo: 4 },
};
const gstRow: StatementRow = { ...base, parts: [{ kind: "gst", label: "GST", amount: 18 }], total: 18 };

// rowToLine drops reference tokens and keys from parts, keeps amounts.
const p = rowToLine({ ...emiRow, parts: [{ kind: "interest", label: "Interest", amount: 120, ref: "[ref:ab12]", refKey: "r_x" }] }, 3, 2);
check("rowToLine: parts carry no refs", same(p.parts, [{ kind: "interest", label: "Interest", amount: 120 }]));
check("rowToLine: untraced key only when untraced", rowToLine({ ...gstRow, untraced: true, taxRefKey: "r_k" }, 0, 1).untracedRefKey === "r_k" && rowToLine({ ...gstRow, untraced: false, taxRefKey: "r_k" }, 0, 1).untracedRefKey === null);
check("rowToLine: loan", p.loanKey === emiRow.loan!.key && p.instalmentNo === emiRow.loan!.instalmentNo && p.position === 3 && p.occurrence === 2);
check("rowToLine: amount and instalment", p.amount === 1000 && p.instalment === "4 of 12" && p.loanLast4 === "8470");

check("status: credit wins", statusOf(line({ credit: true, notMineFor: "Dad" })).kind === "credit");
check("status: personal", statusOf(line({ expense: { id: 1, group: null, canEdit: true } })).kind === "personal");
check("status: group", same(statusOf(line({ expense: { id: 1, group: { id: "g", name: "Goa trip" }, canEdit: true } })), { kind: "group", id: "g", name: "Goa trip" }));
check("status: not mine", same(statusOf(line({ notMineFor: "Dad" })), { kind: "notMine", for: "Dad" }));
check("status: expense deleted returns to not added", statusOf(line({ expense: null })).kind === "notAdded");
check("select: only not added", canSelect(line({})) && !canSelect(line({ credit: true })) && !canSelect(line({ notMineFor: "Dad" })) && !canSelect(line({ expense: { id: 1, group: null, canEdit: true } })));

// Credits are in no total.
const t = ledgerTotals([line({ amount: 640, expense: { id: 1, group: null, canEdit: true } }), line({ amount: 4200, expense: { id: 2, group: { id: "g", name: "G" }, canEdit: true } }), line({ amount: 1150, notMineFor: "Dad" }), line({ amount: 649 }), line({ amount: 30000, credit: true })]);
check("totals", same(t, { charged: 6639, personal: 640, groups: 4200, notMine: 1150, notAdded: 649 }));

// A row files under its own date, not the statement period.
const dec = line({ date: "2026-12-28", period: "2027-01" }), jan = line({ date: "2027-01-03", period: "2027-01" });
check("filter: month is the row date", same(filterLines([dec, jan], { ...ALL, month: "12" }).map((l) => l.date), ["2026-12-28"]));
check("filter: status group", filterLines([line({}), line({ expense: { id: 2, group: { id: "g", name: "G" }, canEdit: true } }), line({ expense: { id: 3, group: { id: "h", name: "H" }, canEdit: true } })], { ...ALL, status: { groupId: "g" } }).length === 1);
check("filter: search is case-blind on description", filterLines([line({ description: "SWIGGY Bangalore" })], { ...ALL, search: "swig" }).length === 1);

// Extra checks.
check("filter: card and kind", filterLines([line({ cardId: "c2" }), line({ kind: "emi" })], { ...ALL, cardId: "c1", kind: "domestic" }).length === 0 && filterLines([line({ cardId: "c2" }), line({})], { ...ALL, cardId: "c1" }).length === 1);
check("filter: personal, notMine, notAdded", filterLines([line({ expense: { id: 1, group: null, canEdit: true } }), line({ notMineFor: "Dad" }), line({}), line({ credit: true })], { ...ALL, status: "personal" }).length === 1
  && filterLines([line({ notMineFor: "Dad" }), line({})], { ...ALL, status: "notMine" }).length === 1
  && filterLines([line({ notMineFor: "Dad" }), line({}), line({ credit: true })], { ...ALL, status: "notAdded" }).length === 1);

// Matching incoming rows to lines on file.
const inc = (index: number, date: string, amount: number, key: string, credit = false) => ({ index, date, amount, key, credit });
const st = (id: number, date: string, amount: number, importKey: string | null, o: Partial<StoredLine> = {}): StoredLine => ({ id, date, amount, importKey, statementId: 7, hasExpense: false, notMine: false, credit: false, ...o });

let m = matchLines([inc(0, "2026-11-03", 200, "K1")], [st(10, "2026-11-03", 200, "K1")], 7);
check("match: same file again, by key", same([...m.update], [[0, 10]]) && m.create.length === 0 && m.remove.length === 0);

// PDF then CSV. Keys differ, day and amount agree.
m = matchLines([inc(0, "2026-11-03", 200, "CSV1")], [st(10, "2026-11-03", 200, "PDF1", { hasExpense: true })], 7);
check("match: other file type keeps the line and its expense", same([...m.update], [[0, 10]]) && m.create.length === 0);

// Two identical coffees stay two lines.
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

// A purchase and its reversal on the same day for the same amount, read
// again from another file type in the other order: each keeps its own line.
m = matchLines(
  [inc(0, "2026-11-03", 500, "CSV-R", true), inc(1, "2026-11-03", 500, "CSV-P")],
  [st(10, "2026-11-03", 500, "PDF-P", { hasExpense: true }), st(11, "2026-11-03", 500, "PDF-R", { credit: true })],
  7,
);
check("match: purchase pairs with purchase, credit with credit", m.update.get(1) === 10 && m.update.get(0) === 11 && m.create.length === 0);
m = matchLines([inc(0, "2026-11-03", 500, "K1", true)], [st(10, "2026-11-03", 500, "K1")], 7);
check("match: a key match with another credit flag is not paired", !m.update.has(0) && same(m.create, [0]));

// Stored lines in any order still pair nth to nth by id.
m = matchLines(
  [inc(0, "2026-11-03", 200, "N0"), inc(1, "2026-11-03", 200, "N1"), inc(2, "2026-11-03", 200, "N2"), inc(3, "2026-11-03", 200, "N3")],
  [st(12, "2026-11-03", 200, "S12"), st(10, "2026-11-03", 200, "S10"), st(13, "2026-11-03", 200, "S13"), st(11, "2026-11-03", 200, "S11")],
  7,
);
check("match: shuffled stored lines pair by id", same([...m.update], [[0, 10], [1, 11], [2, 12], [3, 13]]));

// The key pass finishes before the day-and-amount pass.
m = matchLines([inc(0, "2026-11-03", 200, "K2"), inc(1, "2026-11-03", 200, "K1")], [st(10, "2026-11-03", 200, "K1"), st(11, "2026-11-03", 200, "K2")], 7);
check("match: key pass before day and amount", m.update.get(0) === 11 && m.update.get(1) === 10);

// Two stored lines sharing a key, and two incoming rows with that key.
m = matchLines([inc(0, "2026-11-03", 200, "D"), inc(1, "2026-11-03", 200, "D")], [st(10, "2026-11-03", 200, "D"), st(11, "2026-11-03", 200, "D")], 7);
check("match: duplicate stored keys pair one to one", same([...m.update], [[0, 10], [1, 11]]) && m.create.length === 0);

check("header: needs four digits", validateStatementHeader({ bank: "hdfc", last4: "70", period: "2026-11" }) === "Enter the last four digits of the card.");
check("header: needs a month", validateStatementHeader({ bank: "hdfc", last4: "7043", period: "" }) === "Pick the statement month.");
check("header: unknown bank", validateStatementHeader({ bank: "sbi", last4: "7043", period: "2026-11" }) === "Unknown bank.");
check("header: ok", validateStatementHeader({ bank: "icici", last4: "2210", period: "2026-11" }) === null);

check("not mine: trims and collapses", cleanNotMineName("  Dad   and  Mom ") === "Dad and Mom");
check("not mine: empty is refused", cleanNotMineName("   ") === null);
check("not mine: 40 at most", cleanNotMineName("x".repeat(60))!.length === 40);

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

// A processing fee prints no loan number: it goes to the loan on the same
// card that starts within 45 days after it.
check("loan start: from the first instalment", loanStartDate("2026-08-22", 1) === "2026-08-22");
check("loan start: worked back from a later instalment", loanStartDate("2026-11-22", 4) === "2026-08-22");
check("loan start: number unknown is the date itself", loanStartDate("2026-11-22", null) === "2026-11-22");
check("loan start: month end clamps", loanStartDate("2026-03-31", 2) === "2026-02-28");
const fee = (id: number, cardId: string, date: string): FeeCharge => ({ id, cardId, date, fee: 299, gst: 53.82 });
const espressoStart = { loanKey: "l_espresso", cardId: "c1", start: "2026-08-22" };
const attached = feesByLoan([fee(1, "c1", "2026-08-11")], [espressoStart]);
check("fee: goes to the loan that starts after it", same(attached.byLoan.get("l_espresso")?.map((f) => f.id), [1]) && attached.loose.length === 0);
check("fee: another card's loan is not it", feesByLoan([fee(1, "c2", "2026-08-11")], [espressoStart]).loose.length === 1);
check("fee: a loan that started before it is not it", feesByLoan([fee(1, "c1", "2026-08-23")], [espressoStart]).loose.length === 1);
check("fee: more than 45 days before the start is not it", feesByLoan([fee(1, "c1", "2026-07-07")], [espressoStart]).loose.length === 1);
check("fee: on the 45th day it is", feesByLoan([fee(1, "c1", "2026-07-08")], [espressoStart]).byLoan.has("l_espresso"));
const twoLoans = [espressoStart, { loanKey: "l_phone", cardId: "c1", start: "2026-09-05" }];
check("fee: the nearest start wins", same(feesByLoan([fee(1, "c1", "2026-08-30")], twoLoans).byLoan.get("l_phone")?.map((f) => f.id), [1]));
check("fee: two loans starting the same day is not guessed", feesByLoan([fee(1, "c1", "2026-08-11")], [espressoStart, { ...espressoStart, loanKey: "l_twin" }]).loose.length === 1);
check("fee: a loan with no card is not it", feesByLoan([fee(1, "c1", "2026-08-11")], [{ ...espressoStart, cardId: null }]).loose.length === 1);
// The progress bar: instalments against the length, else principal against what is left.
check("bar: by instalments", loanBarFraction({ paidCount: 4, tenure: 12, principalPaid: 4013, outstanding: null }) === 4 / 12);
check("bar: by principal when the length is not known", loanBarFraction({ paidCount: 4, tenure: null, principalPaid: 3000, outstanding: 9000 }) === 0.25);
check("bar: nothing to measure against", loanBarFraction({ paidCount: 4, tenure: null, principalPaid: 4013, outstanding: null }) === null);
check("bar: never past full", loanBarFraction({ paidCount: 13, tenure: 12, principalPaid: 1, outstanding: null }) === 1);
check("bar: nothing paid, nothing left", loanBarFraction({ paidCount: 0, tenure: null, principalPaid: 0, outstanding: 0 }) === null);
// Where a loan's instalments went, when they all went the same way.
check("went: all to Personal", same(sharedStatus([{ kind: "personal" }, { kind: "personal" }]), { kind: "personal" }));
check("went: all to one group", same(sharedStatus([{ kind: "group", id: "g1", name: "Family" }, { kind: "group", id: "g1", name: "Family" }]), { kind: "group", id: "g1", name: "Family" }));
check("went: mixed", sharedStatus([{ kind: "personal" }, { kind: "notAdded" }]) === null);
check("went: two groups", sharedStatus([{ kind: "group", id: "g1", name: "A" }, { kind: "group", id: "g2", name: "B" }]) === null);
check("went: unknown rows count as mixed", sharedStatus([{ kind: "personal" }, null]) === null && sharedStatus([]) === null);

const cl = (statementId: number, over: Partial<{ hasExpense: boolean; notMine: boolean; credit: boolean; hasParts: boolean }> = {}) => ({
  statementId, hasExpense: false, notMine: false, credit: false, hasParts: true, ...over,
});
const counts = countStatementLines([
  cl(1, { hasExpense: true }), cl(1, { hasExpense: true }), cl(1, { notMine: true }), cl(1), cl(1, { credit: true }),
  cl(2, { hasExpense: true, hasParts: false }), cl(2, { hasExpense: true, hasParts: false }),
  cl(3, { hasExpense: true, hasParts: false }), cl(3, { hasExpense: true }),
]);
check("counts: rows include credits", same(counts.get(1), { rows: 5, added: 2, notMine: 1, notAdded: 1, partial: false }));
check("counts: legacy statement is partial", counts.get(2)?.partial === true && counts.get(2)?.added === 2);
check("counts: one full line is not partial", counts.get(3)?.partial === false);
check("counts: no lines, no entry", !counts.has(4));
check("counts text: full", statementCountsText({ rows: 42, added: 30, notMine: 2, notAdded: 10, partial: false }) === "42 rows · 30 added · 2 not mine · 10 not added");
check("counts text: zeros left out", statementCountsText({ rows: 1, added: 0, notMine: 0, notAdded: 0, partial: false }) === "1 row" && statementCountsText({ rows: 3, added: 3, notMine: 0, notAdded: 0, partial: true }) === "3 rows · 3 added");

// A loan's name is only for reading: imports match loans by their key and
// never change a name; renaming touches the name and nothing else.
async function loanNames() {
  const { renameLoan, setLoanTenure, upsertLoans } = await import("../../src/lib/loans");
  const writes: { op: string; args: Record<string, unknown> }[] = [];
  const instalmentsOnFile: Record<string, { loanLast4: string | null; cardId: string | null }> = {
    l_known00000000000000: { loanLast4: "8470", cardId: "c1" },
  };
  const db = {
    loan: {
      upsert: async (args: Record<string, unknown>) => writes.push({ op: "upsert", args }),
      updateMany: async (args: { where: { loanKey: string } }) => {
        writes.push({ op: "updateMany", args });
        return { count: args.where.loanKey === "l_hasrow000000000000" ? 1 : 0 };
      },
      create: async (args: Record<string, unknown>) => writes.push({ op: "create", args }),
    },
    emiInstalment: {
      findFirst: async (args: { where: { loanKey: string } }) => instalmentsOnFile[args.where.loanKey] ?? null,
    },
  } as never;

  const inst = (loanKey: string) => ({ loanKey, loanLast4: "8470", instalmentNo: 5, date: "2026-12-05", principal: 1000, interest: 163, refKey: null, gst: null, period: "2026-12" });
  await upsertLoans(db, "u_me", "c1", { instalments: [inst("l_hasrow000000000000")], gstMatches: [] }, [], {});
  const up = writes[0]?.args as { where: unknown; create: { name: string }; update: Record<string, unknown> };
  check("loan import: matched by owner and key", same(up.where, { ownerEmail_loanKey: { ownerEmail: "u_me", loanKey: "l_hasrow000000000000" } }));
  check("loan import: a new loan gets the default name", up.create.name === "Loan ••8470");
  check("loan import: an existing loan keeps its name", !("name" in up.update), JSON.stringify(Object.keys(up.update)));

  writes.length = 0;
  check("rename: saved", (await renameLoan("u_me", "l_hasrow000000000000", "  Phone EMI ", db)) === true);
  const ren = writes[0]?.args as { where: unknown; data: Record<string, unknown> };
  check("rename: only the name changes, for this owner's loan", same(ren.where, { ownerEmail: "u_me", loanKey: "l_hasrow000000000000" }) && same(Object.keys(ren.data).sort(), ["name", "updatedAt"]) && ren.data.name === "Phone EMI");

  writes.length = 0;
  check("rename: a loan with no record yet gets one", (await renameLoan("u_me", "l_known00000000000000", "Phone EMI", db)) === true);
  const made = writes.find((w) => w.op === "create")?.args as { data: Record<string, unknown> } | undefined;
  check("rename: the new record carries the name and the loan's own details", !!made && made.data.name === "Phone EMI" && made.data.loanLast4 === "8470" && made.data.cardId === "c1" && made.data.ownerEmail === "u_me");

  writes.length = 0;
  check("length: saved", (await setLoanTenure("u_me", "l_hasrow000000000000", 12, db)) === true);
  const len = writes[0]?.args as { where: unknown; data: Record<string, unknown> };
  check("length: only the length changes, for this owner's loan", same(len.where, { ownerEmail: "u_me", loanKey: "l_hasrow000000000000" }) && same(Object.keys(len.data).sort(), ["tenureMonths", "updatedAt"]) && len.data.tenureMonths === 12);
  writes.length = 0;
  check("length: a loan with no record is refused", (await setLoanTenure("u_me", "l_gone0000000000000", 12, db)) === false);
  check("length: out of range is refused", (await setLoanTenure("u_me", "l_hasrow000000000000", 0, db)) === false && (await setLoanTenure("u_me", "l_hasrow000000000000", 601, db)) === false && (await setLoanTenure("u_me", "l_hasrow000000000000", 2.5, db)) === false);

  writes.length = 0;
  check("rename: a loan not on file is refused", (await renameLoan("u_me", "l_gone0000000000000", "Phone EMI", db)) === false && !writes.some((w) => w.op === "create"));
}

loanNames()
  .catch((e) => {
    console.log(`FAIL loan names threw | ${e instanceof Error ? e.message : e}`);
    failures++;
  })
  .finally(() => process.exit(failures ? 1 : 0));
