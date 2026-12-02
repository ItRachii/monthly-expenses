"use client";

// Pieces of the statement screens. The import screen uses SummaryGrid and
// UnsupportedBankDialog; the others serve Spends, the screen that sorts the lines.
import { useState, type ReactNode } from "react";
import type { ParsedStatement } from "@/lib/statements/types";
import type { LedgerLine } from "@/lib/statements/ledger";
import type { DuplicateView } from "@/lib/statementDuplicates";
import { Modal } from "@/components/Modal";
import { findCategory, formatCategory } from "@/lib/constants";
import { formatINR, shortDate } from "@/lib/format";

const dayLabel = (iso: string) => shortDate(iso, { year: false });

export function SummaryGrid({ summary }: { summary: NonNullable<ParsedStatement["summary"]> }) {
  const money = (n: number | null) => (n === null ? "not printed" : formatINR(n));
  const date = (iso: string | null) => {
    if (!iso) return "not printed";
    return shortDate(iso);
  };
  const cells: [string, string, boolean?][] = [
    ["Total amount due", money(summary.totalDue), true],
    ["Minimum due", money(summary.minimumDue)],
    ["Due date", date(summary.dueDate)],
    ["Previous dues", money(summary.previousDues)],
    ["Payments and credits", money(summary.paymentsCredits)],
    ["Purchases and debits", money(summary.purchases)],
    ["Finance charges", money(summary.financeCharges)],
    ["Credit limit", money(summary.creditLimit)],
    ["Available credit", money(summary.availableCredit)],
    ["Available cash", money(summary.availableCash)],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
      {cells.map(([label, value, strong]) => (
        <div key={label} className="rounded-lg bg-ink/5 p-3">
          <div className="truncate text-xs uppercase tracking-wide text-muted">{label}</div>
          <div className={strong ? "text-base font-semibold" : "font-medium"}>{value}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * A statement line opened up: its breakdown, the exchange rate, loan or GST
 * notes, and the statement it belongs to. Actions go in `children`.
 */
export function RowDetails({
  line,
  loanName,
  statement,
  children,
}: {
  line: LedgerLine;
  /** The loan's name for an EMI line, or null when the loan is not on record. */
  loanName: string | null;
  /** "HDFC ••7043, Nov 2026", or null when not known. */
  statement: string | null;
  children?: ReactNode;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Breakdown</div>
        <table className="w-full text-sm">
          <tbody>
            {line.parts.map((p, i) => (
              <tr key={i}>
                <td className="py-0.5 pr-3 text-muted">{p.label}</td>
                <td className="py-0.5 text-right tabular-nums">{formatINR(p.amount)}</td>
              </tr>
            ))}
            <tr className="border-t border-ink/10 font-semibold">
              <td className="pt-1 pr-3">Total</td>
              <td className="pt-1 text-right tabular-nums">{formatINR(line.amount)}</td>
            </tr>
          </tbody>
        </table>
        {line.foreign ? (
          <div className="mt-2 space-y-0.5 text-xs text-muted">
            <div>
              {line.foreign.currency} {line.foreign.amount.toFixed(2)} at ₹{line.foreign.rate.toFixed(2)} per {line.foreign.currency}
            </div>
            <div>
              Effective rate with markup and GST: ₹{line.foreign.effectiveRate.toFixed(2)} per {line.foreign.currency}
            </div>
          </div>
        ) : null}
        {line.kind === "emi" ? (
          <div className="mt-2 text-xs text-muted">
            {loanName ?? `Loan ••${line.loanLast4 ?? "?"}`}
            {line.instalmentNo ? ` · instalment ${line.instalmentNo}` : ""}
            {line.parts.some((p) => p.kind === "gst") ? "" : ". GST on this interest is billed in a later statement."}
          </div>
        ) : null}
      </div>
      <div className="space-y-1 text-sm">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">Statement</div>
        <div>{statement ?? "Unknown statement"}</div>
        <div className="text-xs text-muted">Date: {shortDate(line.date)}</div>
        {line.linked ? <div className="text-xs text-muted">Linked to an expense you entered by hand.</div> : null}
        {children ? <div className="pt-2">{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * Names a new category for the selected rows. Same rule as the row picker
 * and the server: case, spacing and a plural "s" are ignored, so an
 * existing category is offered instead of a near-duplicate.
 */
export function NewCategoryDialog({
  categories,
  count,
  onApply,
  onClose,
}: {
  categories: string[];
  count: number;
  onApply: (category: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const existing = findCategory(categories, name);
  const formatted = formatCategory(name);

  return (
    <Modal width="24rem" labelledBy="new-category-title" onClose={onClose}>
      <form
        className="modal-pop card w-full space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const c = existing ?? formatted;
          if (c) onApply(c);
        }}
      >
        <h2 id="new-category-title" className="section-title">
          New category
        </h2>
        <div className="space-y-1">
          <label className="label" htmlFor="new-category-name">
            Name
          </label>
          <input
            id="new-category-name"
            className="input"
            data-autofocus
            maxLength={50}
            placeholder="e.g. Pet care"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {existing ? (
            <p className="text-xs text-warning">&ldquo;{existing}&rdquo; is already present; it will be used.</p>
          ) : formatted && formatted !== name.trim() ? (
            <p className="text-xs text-muted">Will be saved as &ldquo;{formatted}&rdquo;.</p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!formatted}>
            Apply to {count} row{count === 1 ? "" : "s"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Shown when the statement names neither bank: only HDFC and ICICI are supported. */
export function UnsupportedBankDialog({
  fileName,
  rows,
  onPickAnother,
  onReviewAnyway,
}: {
  fileName: string;
  rows: number;
  onPickAnother: () => void;
  onReviewAnyway: () => void;
}) {
  return (
    // Esc and a press outside mean "Choose another file".
    <Modal alert width="24rem" labelledBy="unsupported-bank-title" describedBy="unsupported-bank-text" onClose={onPickAnother}>
      <div className="modal-pop card w-full space-y-4">
        <h2 id="unsupported-bank-title" className="section-title">
          Only HDFC and ICICI statements are supported
        </h2>
        <p id="unsupported-bank-text" className="text-sm text-muted">
          <span className="font-medium text-ink">{fileName}</span> does not look like an HDFC Bank or ICICI Bank credit card
          statement. Statements from other banks are not supported yet.
          {rows > 0 ? ` The generic rules did read ${rows} row${rows === 1 ? "" : "s"}, which you can review, but amounts and EMIs may be wrong.` : ""}
        </p>
        <div className="flex justify-end gap-2">
          {rows > 0 ? (
            <button type="button" className="btn-secondary whitespace-nowrap" onClick={onReviewAnyway}>
              Review anyway
            </button>
          ) : null}
          <button type="button" className="btn-primary whitespace-nowrap" data-autofocus onClick={onPickAnother}>
            Choose another file
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** A ticked line held back because it may already be an expense on record. */
export interface DuplicateItem {
  line: LedgerLine;
  how: "exact" | "likely";
  existing: DuplicateView["existing"];
}

/**
 * Lines that may already be expenses on record. Each can be linked to that
 * expense; one that only looks the same can also be added anyway. A line
 * left here stays Not added.
 */
export function DuplicatesDialog({
  items,
  destination,
  pending,
  error,
  onLink,
  onAddAnyway,
  onClose,
}: {
  items: DuplicateItem[];
  /** "Personal" or the group's name the other rows went to. */
  destination: string;
  pending: boolean;
  /** Why an action failed: shown here, as the page's own message sits behind the dialog. */
  error: string | null;
  onLink: (item: DuplicateItem) => void;
  onAddAnyway: (item: DuplicateItem) => void;
  onClose: () => void;
}) {
  return (
    // Nothing closes it while a row is saved.
    <Modal width="36rem" labelledBy="dups-title" describedBy="dups-text" keepOpen={pending} onClose={onClose}>
      <div
        // Phones scroll the whole popup; wider screens keep the header and
        // buttons still and scroll the list.
        className="modal-pop card flex max-h-[90dvh] w-full flex-col gap-4 max-sm:overflow-y-auto"
        data-duplicates
      >
        <div className="space-y-1">
          <h2 id="dups-title" className="section-title">
            {items.length === 1 ? "1 row may already be on record" : `${items.length} rows may already be on record`}
          </h2>
          <p id="dups-text" className="text-sm text-muted">
            <strong className="text-ink">Link to it</strong> ties the row to the expense on record and changes nothing on that expense.{" "}
            <strong className="text-ink">Add anyway</strong> adds it to {destination} as a new expense. A row you leave stays Not added.
          </p>
        </div>

        <ul className="-mx-1 shrink-0 divide-y divide-ink/[0.06] rounded-xl border border-ink/10 sm:min-h-0 sm:flex-1 sm:shrink sm:overflow-y-auto">
          {items.map((d) => (
            <li key={d.line.id} className="space-y-2 px-3 py-2.5" data-dup-row>
              <div className="flex items-baseline gap-3">
                <span className="w-14 shrink-0 text-xs text-muted">{dayLabel(d.line.date)}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium" title={d.line.description}>
                  {d.line.description}
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums">{formatINR(d.line.amount)}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pl-[4.25rem] max-sm:pl-0">
                <p className="min-w-0 text-xs text-muted">
                  {d.how === "exact" ? "Already added from this row." : "Same day and amount, already on record."} In{" "}
                  <span className="font-medium text-ink/80">{d.existing.group?.name ?? "Personal"}</span>
                  {d.existing.item !== d.line.description ? ` as "${d.existing.item}"` : ""}.
                </p>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="chip-btn" disabled={pending} onClick={() => onLink(d)}>
                    Link to it
                  </button>
                  {d.how === "likely" ? (
                    <button type="button" className="chip-btn" disabled={pending} onClick={() => onAddAnyway(d)}>
                      Add anyway
                    </button>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>

        {error ? (
          <div className="alert-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="flex justify-end">
          <button type="button" className="btn-secondary whitespace-nowrap" data-autofocus disabled={pending} onClick={onClose}>
            {pending ? "Saving…" : "Leave them"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
