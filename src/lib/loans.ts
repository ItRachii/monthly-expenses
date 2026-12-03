// EMI instalments on record, for tracing the GST a bank bills later back to
// the instalment it belongs to. Server only.

import { createHmac } from "crypto";
import { inTransaction, prisma, type Db } from "./prisma";
import { formatDate, formatINR, monthLabel, round2, shortDate } from "./format";
import { cleanText } from "./validate";
import { feesByLoan, loanProgress, loanStartDate, loanSummaryFor, statusOf, type FeeCharge, type LedgerLine, type LineStatus, type LoanProgress, type LoanSummaryPayload } from "./statements/ledger";
import { piiSecret } from "./piiCrypto";
import { gstLineageName, type KnownInstalment, type LineagePayload } from "./statements/lineage";

/**
 * The salt the browser uses to key loan numbers for this user. Derived from
 * the PII secret and the user id, so the same loan keys the same way in
 * every statement, and no one without the secret can compute a key.
 */
export function loanSaltFor(userId: string): string {
  return createHmac("sha256", piiSecret()).update(`loan-salt-v1\n${userId}`).digest("hex");
}

const LOAN_KEY = /^l_[A-Za-z0-9_-]{16,64}$/;
const REF_KEY = /^r_[A-Za-z0-9_-]{16,64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-\d{2}$/;
const fin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function validateLineage(p: LineagePayload): string | null {
  if (!Array.isArray(p.instalments) || !Array.isArray(p.gstMatches)) return "Malformed lineage.";
  if (p.instalments.length + p.gstMatches.length > 500) return "Too many instalments at once.";
  for (const i of p.instalments) {
    if (!LOAN_KEY.test(i.loanKey) || !ISO.test(i.date) || !PERIOD.test(i.period)) return "Malformed instalment.";
    if (!fin(i.principal) || !fin(i.interest) || (i.gst !== null && !fin(i.gst))) return "Malformed instalment amount.";
    if (i.loanLast4 !== null && !/^\d{4}$/.test(i.loanLast4)) return "Malformed loan digits.";
    if (i.refKey !== null && !REF_KEY.test(i.refKey)) return "Malformed reference key.";
  }
  for (const g of p.gstMatches) {
    if (!LOAN_KEY.test(g.loanKey) || !ISO.test(g.date) || !PERIOD.test(g.gstPeriod) || !fin(g.gst)) return "Malformed GST match.";
    if (g.refKey !== null && !REF_KEY.test(g.refKey)) return "Malformed reference key.";
    if (g.matchedBy !== "ref" && g.matchedBy !== "amount") return "Malformed GST match.";
  }
  return null;
}

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Records instalments and the GST charges traced to earlier ones. */
export async function saveLineage(ownerEmail: string, cardId: string | null, p: LineagePayload, db: Db = prisma): Promise<void> {
  for (const i of p.instalments) {
    await db.emiInstalment.upsert({
      where: { ownerEmail_loanKey_date: { ownerEmail, loanKey: i.loanKey, date: toDate(i.date) } },
      create: {
        ownerEmail,
        cardId,
        loanKey: i.loanKey,
        loanLast4: i.loanLast4,
        instalmentNo: i.instalmentNo,
        date: toDate(i.date),
        principal: i.principal,
        interest: i.interest,
        refKey: i.refKey,
        gst: i.gst,
        gstPeriod: i.gst !== null ? i.period : null,
        period: i.period,
      },
      update: {
        cardId: cardId ?? undefined,
        loanLast4: i.loanLast4 ?? undefined,
        instalmentNo: i.instalmentNo ?? undefined,
        principal: i.principal,
        interest: i.interest,
        refKey: i.refKey ?? undefined,
        ...(i.gst !== null ? { gst: i.gst, gstPeriod: i.period } : {}),
        period: i.period,
      },
    });
  }
  for (const g of p.gstMatches) {
    // By the cited reference when there is one, else by loan and date.
    const where = g.matchedBy === "ref" && g.refKey ? { ownerEmail, refKey: g.refKey } : { ownerEmail, loanKey: g.loanKey, date: toDate(g.date) };
    await db.emiInstalment.updateMany({ where, data: { gst: g.gst, gstPeriod: g.gstPeriod } });
  }
  await resolvePendingGst(ownerEmail, p.instalments.map((i) => i.refKey).filter((k): k is string => !!k), db);
}

/** The name a loan gets before the user picks one. */
export function defaultLoanName(last4: string | null): string {
  return `Loan ••${last4 ?? "?"}`;
}

/**
 * Makes sure each loan in the payload has a row of its own. A new row is
 * named after its last four digits; an existing name is never touched.
 * Figures come from the statement's loan summary when exactly one matches,
 * and a stored figure is only replaced by a value that is there.
 */
export async function upsertLoans(
  db: Db,
  ownerEmail: string,
  cardId: string | null,
  p: LineagePayload,
  summaries: LoanSummaryPayload[],
  tenures: Record<string, number>,
): Promise<void> {
  const last4s = new Map<string, string | null>();
  for (const i of p.instalments) last4s.set(i.loanKey, last4s.get(i.loanKey) ?? i.loanLast4);
  for (const [loanKey, loanLast4] of last4s) {
    const sum = loanSummaryFor(loanLast4, summaries);
    const tenureMonths = sum?.tenureMonths ?? tenures[loanKey] ?? null;
    const figures = {
      type: sum?.type ?? null,
      bookedOn: sum?.bookedOn ? toDate(sum.bookedOn) : null,
      amount: sum?.amount ?? null,
      tenureMonths,
      ratePct: sum?.ratePct ?? null,
      principalOutstanding: sum?.principalOutstanding ?? null,
      remainingMonths: sum?.remainingMonths ?? null,
    };
    const keep = Object.fromEntries(Object.entries(figures).filter(([, v]) => v !== null));
    await db.loan.upsert({
      where: { ownerEmail_loanKey: { ownerEmail, loanKey } },
      create: { ownerEmail, loanKey, name: defaultLoanName(loanLast4), loanLast4, cardId, ...figures },
      update: { ...(loanLast4 ? { loanLast4 } : {}), ...(cardId ? { cardId } : {}), ...keep, updatedAt: new Date() },
    });
  }
}

/**
 * Gives a loan of this user a new name. The name is only for reading:
 * nothing matches loans by it, and imports never change it. A loan known
 * only from its instalments (imported before loans had a record) gets its
 * record now. False when the user has no such loan.
 */
export async function renameLoan(ownerEmail: string, loanKey: string, name: string, db: Db = prisma): Promise<boolean> {
  const clean = cleanText(name, 40);
  if (!clean) throw new Error("Enter a name for the loan.");
  const updated = await db.loan.updateMany({ where: { ownerEmail, loanKey }, data: { name: clean, updatedAt: new Date() } });
  if (updated.count > 0) return true;
  const known = await db.emiInstalment.findFirst({
    where: { ownerEmail, loanKey },
    orderBy: { date: "desc" },
    select: { loanLast4: true, cardId: true },
  });
  if (!known) return false;
  await db.loan.create({ data: { ownerEmail, loanKey, name: clean, loanLast4: known.loanLast4, cardId: known.cardId } });
  return true;
}

/**
 * Sets how many monthly instalments a loan runs for, when its statements do
 * not print it. A later statement that does print it replaces this. False
 * for a length outside 1 to 600 months or a loan the user has no record of.
 */
export async function setLoanTenure(ownerEmail: string, loanKey: string, months: number, db: Db = prisma): Promise<boolean> {
  if (!Number.isInteger(months) || months < 1 || months > 600) return false;
  const updated = await db.loan.updateMany({ where: { ownerEmail, loanKey }, data: { tenureMonths: months, updatedAt: new Date() } });
  return updated.count > 0;
}

// ---- GST added before its instalment was on record ---------------------
// A lone GST line cites the reference of the interest line it taxes. When
// that line's statement has not been uploaded yet, the user can still add
// the charge. It is remembered here by the reference's key, flagged on the
// expense, and traced the moment the earlier statement is uploaded.

export interface PendingGstInput {
  expenseId: number;
  refKey: string;
  amount: number;
  /** YYYY-MM-DD printed on the GST line, normally the instalment's own date. */
  date: string;
  /** Statement month that billed the GST, YYYY-MM. */
  period: string;
}

export async function recordPendingGst(ownerEmail: string, input: PendingGstInput, db: Db = prisma): Promise<void> {
  await db.gstPending.create({
    data: { ownerEmail, expenseId: input.expenseId, refKey: input.refKey, amount: input.amount, date: toDate(input.date), period: input.period },
  });
}

/** The reason shown on the expense while its GST charge is untraced. */
export function pendingGstReason(p: { amount: number; date: Date }): string {
  const iso = formatDate(p.date);
  const day = shortDate(iso, { padDay: false });
  return (
    `This GST charge of ${formatINR(p.amount)} dated ${day} cites a reference that is not on record. ` +
    `It is most likely GST on an EMI instalment billed in the ${monthLabel(iso.slice(0, 7))} statement. ` +
    `Upload that statement on the Statements page and this charge will be traced to its instalment by the reference and renamed.`
  );
}

/** Reasons for the expenses that still carry an untraced GST charge. */
export async function pendingFlagsFor(expenseIds: number[]): Promise<Map<number, string>> {
  const flags = new Map<number, string>();
  if (expenseIds.length === 0) return flags;
  const rows = await prisma.gstPending.findMany({ where: { expenseId: { in: expenseIds }, resolvedAt: null } });
  for (const r of rows) flags.set(r.expenseId, pendingGstReason(r));
  return flags;
}

/**
 * Traces every pending GST charge whose cited reference is now on record:
 * the instalment gets its GST, the expense its lineage name, and the flag
 * is cleared. Returns how many were traced.
 */
export async function resolvePendingGst(ownerEmail: string, refKeys: string[], db: Db = prisma): Promise<number> {
  if (refKeys.length === 0) return 0;
  const pending = await db.gstPending.findMany({ where: { ownerEmail, resolvedAt: null, refKey: { in: refKeys } } });
  let traced = 0;
  for (const p of pending) {
    const inst = await db.emiInstalment.findFirst({ where: { ownerEmail, refKey: p.refKey } });
    if (!inst) continue;
    await inTransaction(db, async (tx) => {
      await tx.emiInstalment.update({ where: { id: inst.id }, data: { gst: p.amount, gstPeriod: p.period } });
      await tx.expense.updateMany({ where: { id: p.expenseId }, data: { item: gstLineageName(inst) } });
      await tx.gstPending.update({ where: { id: p.id }, data: { resolvedAt: new Date(), resolvedInstalmentId: inst.id } });
    });
    traced++;
  }
  return traced;
}

/** Every instalment on record, for the browser to trace GST charges against. */
export async function listInstalments(ownerEmail: string): Promise<KnownInstalment[]> {
  const rows = await prisma.emiInstalment.findMany({ where: { ownerEmail }, orderBy: [{ loanKey: "asc" }, { date: "asc" }] });
  return rows.map((r) => ({
    loanKey: r.loanKey,
    loanLast4: r.loanLast4,
    instalmentNo: r.instalmentNo,
    date: formatDate(r.date),
    principal: r.principal,
    interest: r.interest,
    refKey: r.refKey,
    gst: r.gst,
    period: r.period,
  }));
}

export interface LoanView {
  loanKey: string;
  loanLast4: string | null;
  card: string | null;
  name: string;
  type: string | null;
  tenureMonths: number | null;
  principalOutstanding: number | null;
  progress: LoanProgress;
  instalments: {
    id: number;
    instalmentNo: number | null;
    date: string;
    principal: number;
    interest: number;
    gst: number | null;
    gstPeriod: string | null;
    period: string;
    /** Where the statement line of this instalment stands, null when there is none. */
    status: LineStatus | null;
  }[];
  /** Processing fees charged when the loan was booked, with the GST on each (see feesByLoan). */
  fees: { id: number; date: string; fee: number; gst: number; status: LineStatus }[];
}

/** Instalments grouped by loan, with each loan's name, progress and processing fees, for the EMIs tab. */
export async function listLoans(ownerEmail: string): Promise<LoanView[]> {
  return (await listLoansWithFees(ownerEmail)).loans;
}

/** The fee label the statement reader gives a loan's processing fee. */
const EMI_FEE_LABEL = "EMI processing fee";

/**
 * Loans as listLoans gives them, and the ids of processing fee lines no loan
 * could be matched to, for the EMIs tab to show apart.
 */
export async function listLoansWithFees(ownerEmail: string): Promise<{ loans: LoanView[]; looseFeeLineIds: number[] }> {
  const [rows, loanRows, emiLines, statements, feeLines] = await Promise.all([
    prisma.emiInstalment.findMany({ where: { ownerEmail }, orderBy: [{ loanKey: "asc" }, { date: "asc" }], include: { card: true } }),
    prisma.loan.findMany({ where: { ownerEmail } }),
    prisma.statementLine.findMany({
      where: { ownerEmail, kind: "emi", loanKey: { not: null } },
      select: { loanKey: true, date: true, credit: true, notMineFor: true, expense: { select: { ownerEmail: true, group: { select: { id: true, name: true } } } } },
    }),
    prisma.cardStatement.findMany({ where: { card: { ownerEmail } }, select: { cardId: true, period: true } }),
    // A processing fee prints no loan number: it is a line of its own.
    prisma.statementLine.findMany({
      where: { ownerEmail, credit: false, parts: { array_contains: [{ kind: "fee", label: EMI_FEE_LABEL }] } },
      select: { id: true, cardId: true, date: true, parts: true, credit: true, notMineFor: true, expense: { select: { ownerEmail: true, group: { select: { id: true, name: true } } } } },
    }),
  ]);
  const stored = new Map(loanRows.map((l) => [l.loanKey, l]));
  const newest = new Map<string, string>();
  for (const st of statements) if (!newest.has(st.cardId) || st.period > newest.get(st.cardId)!) newest.set(st.cardId, st.period);
  const statusAt = new Map<string, LineStatus>();
  for (const l of emiLines) {
    const e = l.expense;
    statusAt.set(
      `${l.loanKey}|${formatDate(l.date)}`,
      statusOf({ credit: l.credit, notMineFor: l.notMineFor, expense: e ? { id: 0, group: e.ownerEmail ? null : e.group, canEdit: false } : null } as LedgerLine),
    );
  }

  const statusOfLine = (l: { credit: boolean; notMineFor: string | null; expense: { ownerEmail: string | null; group: { id: string; name: string } | null } | null }) =>
    statusOf({ credit: l.credit, notMineFor: l.notMineFor, expense: l.expense ? { id: 0, group: l.expense.ownerEmail ? null : l.expense.group, canEdit: false } : null } as LedgerLine);
  const partsSum = (parts: unknown, kind: string) =>
    round2((Array.isArray(parts) ? (parts as { kind?: string; amount?: number }[]) : []).filter((x) => x.kind === kind).reduce((s, x) => s + (typeof x.amount === "number" ? x.amount : 0), 0));
  const fees: FeeCharge[] = feeLines.map((l) => ({ id: l.id, cardId: l.cardId, date: formatDate(l.date), fee: partsSum(l.parts, "fee"), gst: partsSum(l.parts, "gst") }));
  const feeStatus = new Map(feeLines.map((l) => [l.id, statusOfLine(l)]));

  const grouped = new Map<string, typeof rows>();
  for (const r of rows) grouped.set(r.loanKey, [...(grouped.get(r.loanKey) ?? []), r]);
  const starts = [...grouped].map(([loanKey, list]) => ({
    loanKey,
    cardId: list.find((r) => r.cardId)?.cardId ?? null,
    start: loanStartDate(formatDate(list[0].date), list[0].instalmentNo),
  }));
  const { byLoan, loose } = feesByLoan(fees, starts);

  const loans: LoanView[] = [];
  for (const [loanKey, list] of grouped) {
    const row = stored.get(loanKey);
    const loanLast4 = row?.loanLast4 ?? list.find((r) => r.loanLast4)?.loanLast4 ?? null;
    const cardRow = list.find((r) => r.card)?.card ?? null;
    const instalments = list.map((r) => ({
      id: r.id,
      instalmentNo: r.instalmentNo,
      date: formatDate(r.date),
      principal: r.principal,
      interest: r.interest,
      gst: r.gst,
      gstPeriod: r.gstPeriod,
      period: r.period,
      status: statusAt.get(`${loanKey}|${formatDate(r.date)}`) ?? null,
    }));
    const tenureMonths = row?.tenureMonths ?? null;
    loans.push({
      loanKey,
      loanLast4,
      card: cardRow ? `${cardRow.bank === "hdfc" ? "HDFC Bank" : cardRow.bank === "icici" ? "ICICI Bank" : "Card"} •••• ${cardRow.last4}` : null,
      name: row?.name ?? defaultLoanName(loanLast4),
      type: row?.type ?? null,
      tenureMonths,
      principalOutstanding: row?.principalOutstanding ?? null,
      progress: loanProgress(instalments, tenureMonths, cardRow ? newest.get(cardRow.id) ?? null : null),
      instalments,
      fees: (byLoan.get(loanKey) ?? []).map((f) => ({ id: f.id, date: f.date, fee: f.fee, gst: f.gst, status: feeStatus.get(f.id) ?? { kind: "notAdded" } })),
    });
  }
  return { loans, looseFeeLineIds: loose.map((f) => f.id) };
}

/**
 * Before instalments are removed: every GST charge traced to one goes back
 * to pending, flagged on its expense, so uploading the statement that billed
 * the instalment again traces it again.
 * - Traced on the server (its statement came later): its pending row was
 *   marked resolved, and is unmarked.
 * - Traced in the browser as it was imported: it has no pending row, only
 *   the instalment's name, so it is given one by the reference it cites.
 *   One matched by amount alone cites none and keeps its name.
 */
export async function returnGstToPending(tx: Db, ownerEmail: string, instalmentIds: number[]): Promise<void> {
  if (instalmentIds.length === 0) return;
  await tx.gstPending.updateMany({
    where: { ownerEmail, resolvedInstalmentId: { in: instalmentIds } },
    data: { resolvedAt: null, resolvedInstalmentId: null },
  });
  const traced = await tx.emiInstalment.findMany({ where: { id: { in: instalmentIds }, refKey: { not: null }, gst: { not: null } } });
  for (const inst of traced) {
    const charges = await tx.expense.findMany({
      where: { item: gstLineageName(inst), statement: { card: { ownerEmail } }, gstPending: { none: { resolvedAt: null } } },
      select: { id: true, amount: true },
    });
    for (const e of charges)
      await tx.gstPending.create({
        data: { ownerEmail, expenseId: e.id, refKey: inst.refKey!, amount: e.amount, date: inst.date, period: inst.gstPeriod ?? inst.period },
      });
  }
}

/** Removes every instalment of a loan, its GST charges going back to pending. */
export async function deleteLoan(ownerEmail: string, loanKey: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const ids = (await tx.emiInstalment.findMany({ where: { ownerEmail, loanKey }, select: { id: true } })).map((i) => i.id);
    await returnGstToPending(tx, ownerEmail, ids);
    await tx.emiInstalment.deleteMany({ where: { id: { in: ids } } });
    await tx.loan.deleteMany({ where: { ownerEmail, loanKey } });
  });
}
