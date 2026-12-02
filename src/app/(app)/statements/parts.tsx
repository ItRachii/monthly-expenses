"use client";

// Pieces of the statement screens. The import screen uses SummaryGrid and
// UnsupportedBankDialog; the others serve the screen that sorts the lines.
import { useState } from "react";
import type { ParsedStatement, StatementRow } from "@/lib/statements/types";
import type { DuplicateView } from "@/lib/statementDuplicates";
import { CategorySelect } from "@/components/CategorySelect";
import { Modal } from "@/components/Modal";
import { findCategory, formatCategory } from "@/lib/constants";
import { formatINR, shortDate } from "@/lib/format";

const dayLabel = (iso: string) => shortDate(iso, { year: false });

/** What to do with a ticked row that is already on record. "add" is only offered for likely matches. */
export type Choice = "skip" | "replace" | "add";

/** Where an expense on record lives, for labels: "Personal" or the group's name. */
export const placeOf = (d: DuplicateView) => d.existing.group?.name ?? "Personal";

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

/** A row opened up: its breakdown, loan or GST notes, and its category. */
export function RowDetails({
  row,
  isAdded,
  category,
  categories,
  onCategory,
}: {
  row: StatementRow;
  isAdded: boolean;
  category: string;
  categories: string[];
  onCategory: (c: string) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Breakdown</div>
        <table className="w-full text-sm">
          <tbody>
            {row.parts.map((p, i) => (
              <tr key={i}>
                <td className="py-0.5 pr-3 text-muted">{p.label}</td>
                <td className="py-0.5 text-right">{formatINR(p.amount)}</td>
              </tr>
            ))}
            <tr className="border-t border-ink/10 font-semibold">
              <td className="pt-1 pr-3">Total</td>
              <td className="pt-1 text-right">{formatINR(row.total)}</td>
            </tr>
          </tbody>
        </table>
        {row.foreign ? (
          <div className="mt-2 space-y-0.5 text-xs text-muted">
            <div>
              {row.foreign.currency} {row.foreign.amount.toFixed(2)} at ₹{row.foreign.rate.toFixed(2)} per {row.foreign.currency}
            </div>
            <div>
              Effective rate with markup and GST: ₹{row.foreign.effectiveRate.toFixed(2)} per {row.foreign.currency}
            </div>
          </div>
        ) : null}
        {row.kind === "emi" ? (
          <div className="mt-2 text-xs text-muted">
            Loan …{row.loan?.last4 ?? "?"}
            {row.loan?.instalmentNo ? ` · instalment #${row.loan.instalmentNo}` : ""}
            {row.parts.some((p) => p.kind === "gst")
              ? ""
              : ". GST on this interest is billed in a later statement and will be traced back here by its reference."}
          </div>
        ) : null}
        {row.gstFor ? (
          <div className="mt-2 text-xs text-muted">
            Belongs to instalment #{row.gstFor.instalmentNo ?? "?"} of loan …{row.gstFor.loanLast4 ?? "?"}, billed on {row.gstFor.date}
            {row.gstFor.matchedBy === "ref" ? ", matched by its reference." : ", matched by date and amount."}
          </div>
        ) : null}
        {row.untraced ? (
          <div className="mt-2 text-xs text-warning">
            Cites a reference that is not on record. Upload the statement that billed the charge it taxes. You can add this row now: the
            expense carries a warning until that statement is uploaded, and is then traced to its instalment by the reference and renamed.
          </div>
        ) : null}
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Category</div>
        {isAdded ? <div className="text-sm">{category}</div> : <CategorySelect categories={categories} value={category} onChange={onCategory} />}
        <div className="mt-2 text-xs text-muted">Date: {row.date}</div>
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

/**
 * Asks what to do with ticked rows that are already expenses: replace the
 * expense on record with this read (it stays where it is, no second copy)
 * or skip the row. New rows in the batch are added either way.
 */
export function DuplicatesDialog({
  review,
  destination,
  pending,
  error,
  onChoice,
  onAll,
  onCancel,
  onConfirm,
}: {
  review: { rows: StatementRow[]; dups: Map<string, DuplicateView>; choice: Map<string, Choice> };
  destination: string;
  pending: boolean;
  /** Why adding failed: shown here, as the page's own message sits behind the dialog. */
  error: string | null;
  onChoice: (rowId: string, c: Choice) => void;
  onAll: (c: Choice) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dupRows = review.rows.filter((r) => review.dups.has(r.id));
  const fresh = review.rows.length - dupRows.length;
  const replacing = [...review.choice.values()].filter((c) => c === "replace").length;
  const keeping = [...review.choice.values()].filter((c) => c === "add").length;
  const skipping = dupRows.length - replacing - keeping;
  const adding = fresh + keeping;
  const action =
    adding + replacing === 0
      ? "Skip them"
      : [adding > 0 ? `Add ${adding} new` : "", replacing > 0 ? `replace ${replacing}` : ""].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase());

  return (
    // Nothing closes it while the rows are saved.
    <Modal width="36rem" labelledBy="dups-title" describedBy="dups-text" keepOpen={pending} onClose={onCancel}>
      <div
        // Phones scroll the whole popup; wider screens keep the header and
        // buttons still and scroll the list.
        className="modal-pop card flex max-h-[90dvh] w-full flex-col gap-4 max-sm:overflow-y-auto"
        data-duplicates
      >
        <div className="space-y-1">
          <h2 id="dups-title" className="section-title">
            {dupRows.length === 1 ? "1 of these is already added" : `${dupRows.length} of these are already added`}
          </h2>
          <p id="dups-text" className="text-sm text-muted">
            <strong className="text-ink">Replace</strong> overwrites the expense on record with this row (date, amount, description, category), where
            it is, with no second copy. <strong className="text-ink">Skip</strong> leaves it as it is. A row that only looks the same can also be kept
            as a separate expense.
            {fresh > 0 ? ` The ${fresh} new row${fresh === 1 ? "" : "s"} go${fresh === 1 ? "es" : ""} to ${destination} either way.` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">For all:</span>
          <button type="button" className="chip-btn" disabled={pending} onClick={() => onAll("skip")}>
            Skip all
          </button>
          <button type="button" className="chip-btn" disabled={pending} onClick={() => onAll("replace")}>
            Replace all
          </button>
        </div>

        <ul className="-mx-1 shrink-0 divide-y divide-ink/[0.06] rounded-xl border border-ink/10 sm:min-h-0 sm:flex-1 sm:shrink sm:overflow-y-auto">
          {dupRows.map((r) => {
            const d = review.dups.get(r.id)!;
            const choice = review.choice.get(r.id) ?? "skip";
            const options: Choice[] = d.how === "exact" ? ["skip", "replace"] : ["skip", "replace", "add"];
            const elsewhere = placeOf(d) !== destination;
            return (
              <li key={r.id} className="space-y-2 px-3 py-2.5" data-dup-row>
                <div className="flex items-baseline gap-3">
                  <span className="w-14 shrink-0 text-xs text-muted">{dayLabel(r.date)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium" title={r.description}>
                    {r.description}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{formatINR(r.total)}</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pl-[4.25rem] max-sm:pl-0">
                  <p className="min-w-0 text-xs text-muted">
                    {d.how === "exact" ? "Same row, already read from this statement." : "Same day and amount, already on record."} In{" "}
                    <span className="font-medium text-ink/80">{placeOf(d)}</span>
                    {d.existing.item !== r.description ? ` as "${d.existing.item}"` : ""}
                    {elsewhere && choice === "replace" ? `; replacing keeps it in ${placeOf(d)}` : ""}.
                  </p>
                  <div role="radiogroup" aria-label={`What to do with ${r.description}`} className="inline-flex shrink-0 rounded-lg border border-ink/10 p-0.5">
                    {options.map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={choice === c}
                        disabled={pending}
                        onClick={() => onChoice(r.id, c)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          choice === c ? (c === "replace" ? "bg-warning/15 text-warning" : "bg-ink/10 text-ink") : "text-muted hover:text-ink"
                        }`}
                      >
                        {c === "skip" ? "Skip" : c === "replace" ? "Replace" : "Keep both"}
                      </button>
                    ))}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        {error ? (
          <div className="alert-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <span className="text-xs text-muted sm:mr-auto" aria-live="polite">
            {adding} new · {replacing} to replace · {skipping} to skip
          </span>
          <button type="button" className="btn-secondary whitespace-nowrap" disabled={pending} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn-primary whitespace-nowrap" data-autofocus disabled={pending} onClick={onConfirm}>
            {pending ? "Saving…" : action}
          </button>
        </div>
      </div>
    </Modal>
  );
}
