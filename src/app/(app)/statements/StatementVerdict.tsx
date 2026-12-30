import { formatINR, monthLabel, shortDate } from "@/lib/format";
import type { StatementReview } from "@/lib/cardReviewData";
import { budgetWords, limitWords, type BudgetVerdict, type LimitVerdict } from "@/lib/cardReview";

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
    `${monthLabel(r.period).split(" ")[0]} statement`,
    r.dueDate ? `due ${shortDate(r.dueDate, { year: false, padDay: false })}` : null,
    r.totalDue !== null ? formatINR(r.totalDue) : null,
  ].filter(Boolean);
  const words = budgetWords(r.budgetVerdict);

  return (
    <div className="space-y-3">
      <div>
        <h2 className="section-title">{label}</h2>
        <p className="text-sm text-muted">{head.join(" · ")}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted">Spent</dt>
        <dd className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {r.rowsKept ? (
            <>
              <span className="tabular-nums">
                <span className="figure">{formatINR(r.spent)}</span>
                {r.budget !== null ? <span className="text-muted"> of {formatINR(r.budget)}</span> : null}
                {onEditBudget && r.budget !== null ? (
                  <button type="button" className="ml-2 text-xs link" onClick={onEditBudget}>
                    Edit
                  </button>
                ) : null}
              </span>
              {words ? (
                <span className={`font-medium ${budgetTone(r.budgetVerdict)}`}>{words}</span>
              ) : onEditBudget ? (
                <button type="button" className="text-xs link" onClick={onEditBudget}>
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
