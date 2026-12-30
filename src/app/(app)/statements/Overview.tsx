"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatINR } from "@/lib/format";
import { setBudgetAction } from "@/lib/actions/cards";
import type { CardReview, ReviewData } from "@/lib/cardReviewData";
import { isMoneyInput } from "@/components/IncomePrompt";
import { CategoryDonut, buildPalette } from "@/components/charts/Charts";
import { StatementVerdict } from "./StatementVerdict";
import { EmiBars, LimitLine, SpendBars } from "./OverviewCharts";
import { InfoTip } from "@/components/InfoTip";

const chip = (on: boolean) => `chip-btn ${on ? "border-primary/40 bg-primary/10" : ""}`;

/**
 * The card review: for each card, its latest statement against the budget
 * and the limit, with the last six statements' trend; then EMIs against
 * regular income; then where the latest statements' money went.
 */
export function Overview({ data, initialCard, hasIncome }: { data: ReviewData; initialCard: string | null; hasIncome: boolean }) {
  const [card, setCard] = useState<string | null>(initialCard);
  const withStatements = data.cards.filter((c) => c.statements.length > 0);
  const shown = card === null ? withStatements : withStatements.filter((c) => c.cardId === card);

  // EMI total per statement month, across cards.
  const emiPoints = useMemo(() => {
    const by = new Map<string, number>();
    for (const c of withStatements) for (const s of c.statements) by.set(s.period, (by.get(s.period) ?? 0) + s.emiTotal);
    return [...by].map(([period, total]) => ({ period, total }));
  }, [withStatements]);

  // Categories of each shown card's latest statement.
  const categories = useMemo(() => shown.flatMap((c) => c.statements[0]?.categories ?? []), [shown]);
  const palette = useMemo(() => buildPalette(categories), [categories]);
  const [slice, setSlice] = useState<string | null>(null);

  if (withStatements.length === 0) {
    return (
      <div className="card space-y-3 text-sm">
        <p className="text-muted">Import a statement to see your card review.</p>
        <Link href="/statements/import" className="btn-primary inline-flex">
          Import statement
        </Link>
      </div>
    );
  }

  const emi = data.emi;
  return (
    <div className="space-y-6">
      {withStatements.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Card">
          <button type="button" aria-pressed={card === null} className={chip(card === null)} onClick={() => setCard(null)}>
            All cards
          </button>
          {withStatements.map((c) => (
            <button key={c.cardId} type="button" aria-pressed={card === c.cardId} className={chip(card === c.cardId)} onClick={() => setCard(c.cardId)}>
              {c.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="page-grid">
        {shown.map((c) => (
          <CardBlock key={c.cardId} card={c} wide={shown.length === 1} />
        ))}

        <section className={`card col-span-full min-w-0 space-y-3 ${categories.length > 0 ? "lg:col-span-6" : ""}`}>
          <h2 className="section-title">EMIs</h2>
          {emi.monthly > 0 ? (
            <p className="text-sm">
              <span className="figure">{formatINR(emi.monthly)}</span> a month
              {emi.pct !== null ? (
                <>
                  {" · "}
                  <span className={emi.heavy ? "font-medium text-warning" : ""}>
                    {emi.over100 ? "over 100%" : `${emi.pct}%`} of regular income
                  </span>
                  {emi.heavy ? <span className="font-medium text-warning"> · Heavy</span> : null}
                </>
              ) : null}
            </p>
          ) : (
            <p className="text-sm text-muted">No active EMIs.</p>
          )}
          {emi.monthly > 0 && emi.pct === null ? (
            <p className="text-sm text-muted">
              {hasIncome ? "Set this month's regular income to see this against what you earn." : "Add your monthly income to see this against what you earn."}{" "}
              <Link href="/profile" className="link">
                Profile
              </Link>
            </p>
          ) : null}
          <EmiBars points={emiPoints} />
        </section>

        {categories.length > 0 ? (
          <div className="col-span-full min-w-0 lg:col-span-6">
            <CategoryDonut title="Where it went (latest statement)" rows={categories} palette={palette} selected={slice} onSelect={setSlice} onClear={() => setSlice(null)} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** One card: its latest statement's verdict and the budget editor, then the trend. */
function CardBlock({ card, wide }: { card: CardReview; /** The only card shown: takes the full row. */ wide: boolean }) {
  const latest = card.statements[0];
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  function open() {
    setAmount(latest.budget !== null ? String(latest.budget) : "");
    setError(null);
    setEditing(true);
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await setBudgetAction(card.cardId, latest.period, amount);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEditing(false);
      router.refresh();
    });
  }

  return (
    <section className={`card col-span-full min-w-0 space-y-4 ${wide ? "" : "lg:col-span-6"}`}>
      <StatementVerdict review={latest} label={card.label} onEditBudget={open} />
      {editing ? (
        <form onSubmit={save} className="space-y-2">
          <label className="label" htmlFor={`budget-${card.cardId}`}>
            Budget for each statement (₹)
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              id={`budget-${card.cardId}`}
              className="input w-40"
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                if (isMoneyInput(e.target.value)) setAmount(e.target.value);
                setError(null);
              }}
              placeholder="e.g. 40000"
              autoFocus
            />
            <button type="submit" className="btn-primary" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
          <div className="flex items-center gap-1 text-xs text-muted">
            <p>{latest.budget === null ? "Applies to every statement of this card." : "Applies from this statement on."}</p>
            {latest.budget === null ? null : <InfoTip label="changing the budget">Earlier statements keep the budget they had.</InfoTip>}
          </div>
          {error ? <div className="alert-error">{error}</div> : null}
        </form>
      ) : null}
      <SpendBars statements={card.statements} />
      <LimitLine statements={card.statements} />
    </section>
  );
}
