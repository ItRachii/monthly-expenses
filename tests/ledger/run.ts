// Unit checks for the card spends ledger (no database). Run with `npm run test:ledger`.
import { canSelect, filterLines, groupByMonth, ledgerTotals, rowToLine, statusOf, type LedgerFilter, type LedgerLine } from "../../src/lib/statements/ledger";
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
check("group by month", same(groupByMonth([dec, jan]).map((g) => g.month), ["2027-01", "2026-12"]));
check("filter: status group", filterLines([line({}), line({ expense: { id: 2, group: { id: "g", name: "G" }, canEdit: true } }), line({ expense: { id: 3, group: { id: "h", name: "H" }, canEdit: true } })], { ...ALL, status: { groupId: "g" } }).length === 1);
check("filter: search is case-blind on description", filterLines([line({ description: "SWIGGY Bangalore" })], { ...ALL, search: "swig" }).length === 1);

// Extra checks.
check("group by month: charged skips credits", groupByMonth([line({ amount: 50 }), line({ amount: 70.1 }), line({ amount: 999, credit: true })])[0].charged === 120.1);
check("filter: card and kind", filterLines([line({ cardId: "c2" }), line({ kind: "emi" })], { ...ALL, cardId: "c1", kind: "domestic" }).length === 0 && filterLines([line({ cardId: "c2" }), line({})], { ...ALL, cardId: "c1" }).length === 1);
check("filter: personal, notMine, notAdded", filterLines([line({ expense: { id: 1, group: null, canEdit: true } }), line({ notMineFor: "Dad" }), line({}), line({ credit: true })], { ...ALL, status: "personal" }).length === 1
  && filterLines([line({ notMineFor: "Dad" }), line({})], { ...ALL, status: "notMine" }).length === 1
  && filterLines([line({ notMineFor: "Dad" }), line({}), line({ credit: true })], { ...ALL, status: "notAdded" }).length === 1);

process.exit(failures ? 1 : 0);
