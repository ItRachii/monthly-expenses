import { formatINR, shortDate } from "@/lib/format";
import { monthLabel } from "@/lib/format";
import type { StatementReview } from "@/lib/cardReviewData";
import type { BudgetVerdict, LimitVerdict } from "@/lib/cardReview";

/** "Over by ₹4,970", "Close", "On track", or null without a budget. */
export function budgetWords(v: BudgetVerdict): string | null {
  if (v.kind === "over") return `Over by ${formatINR(v.by)}`;
  if (v.kind === "close") return "Close";
  if (v.kind === "onTrack") return "On track";
  return null;
}

/** "Heavy", "Very heavy", or null when the limit is fine or unknown. */
export function limitWords(v: LimitVerdict): string | null {
  if (v.kind === "veryHeavy") return "Very heavy";
  if (v.kind === "heavy") return "Heavy";
  return null;
}

const budgetTone = (v: BudgetVerdict) => (v.kind === "over" ? "text-negative" : v.kind === "close" ? "text-warning" : "text-muted");
const limitTone = (v: LimitVerdict) => (v.kind === "veryHeavy" ? "text-negative" : v.kind === "heavy" ? "text-warning" : "text-muted");

/**
 * One statement's figures: what it spent against the budget and how much of
 * the card's limit it used. No charts. Used on Overview, above Spends after
 * an import, and nowhere that shows income.
 */
export function StatementVerdict({
  review,
  label,
  onEditBudget,
}: {
  review: StatementReview;
  label: string;
  /** Opens the budget editor. Without it, no budget control shows. */
  onEditBudget?: () => void;
}) {
  const r = review;
  const head = [
    label,
    `${monthLabel(r.period).split(" ")[0]} statement`,
    r.dueDate ? `due ${shortDate(r.dueDate, { year: false, padDay: false })}` : null,
    r.totalDue !== null ? formatINR(r.totalDue) : null,
  ].filter(Boolean);
  const words = budgetWords(r.budgetVerdict);

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{head.join(" · ")}</p>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted">Spent</dt>
        <dd className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {r.rowsKept ? (
            <>
              <span className="tabular-nums">
                {formatINR(r.spent)}
                {r.budget !== null ? <span className="text-muted"> of {formatINR(r.budget)}</span> : null}
                {onEditBudget && r.budget !== null ? (
                  <button type="button" className="ml-2 text-xs text-primary underline" onClick={onEditBudget}>
                    Edit
                  </button>
                ) : null}
              </span>
              {words ? (
                <span className={`font-medium ${budgetTone(r.budgetVerdict)}`}>{words}</span>
              ) : onEditBudget ? (
                <button type="button" className="text-xs text-primary underline" onClick={onEditBudget}>
                  Set a budget
                </button>
              ) : null}
            </>
          ) : (
            <span className="text-muted">Rows not kept for this statement</span>
          )}
        </dd>
        <dt className="text-muted">Limit used</dt>
        <dd className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {r.limit.kind === "na" ? (
            <span className="text-muted">n/a</span>
          ) : (
            <>
              <span className="tabular-nums">
                {r.limit.pct}%<span className="text-muted"> of {formatINR(r.creditLimit ?? 0)}</span>
              </span>
              {limitWords(r.limit) ? <span className={`font-medium ${limitTone(r.limit)}`}>{limitWords(r.limit)}</span> : null}
            </>
          )}
        </dd>
      </dl>
    </div>
  );
}
