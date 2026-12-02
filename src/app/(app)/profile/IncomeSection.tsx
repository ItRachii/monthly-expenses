"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { revealIncomeAction } from "@/lib/actions/profile";
import { deleteIncomeItemAction, saveIncomeAction } from "@/lib/actions/income";
import { ChevronRightIcon, EyeIcon, EyeOffIcon, PencilIcon } from "@/components/Icons";
import { AddIncomeButton, isMoneyInput } from "@/components/IncomePrompt";
import { IncomeItemDialog } from "@/components/IncomeItemDialog";
import { monthLabel } from "@/components/MonthSelect";
import { MonthPicker } from "@/components/MonthPicker";
import { formatINR } from "@/lib/format";
import {
  INCOME_KINDS,
  INCOME_KIND_LABELS,
  incomeMonthOptions,
  regularForMonth,
  totalForMonth,
  type IncomeEntry,
  type IncomeItem,
} from "@/lib/incomeMath";

type Revealed = { history: IncomeEntry[]; items: IncomeItem[] };
type DialogState = { initial: Parameters<typeof IncomeItemDialog>[0]["initial"]; lockKind: boolean };

/**
 * The Income card on the profile page. The page passes no amounts: they are
 * fetched by the eye button and dropped again when it hides them.
 */
export function IncomeSection({
  hasRegular,
  canReveal,
  currentMonth,
}: {
  /** A repeating monthly amount is set. */
  hasRegular: boolean;
  /** A repeating amount or any dated entry exists. */
  canReveal: boolean;
  currentMonth: string;
}) {
  const months = incomeMonthOptions(currentMonth);
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [month, setMonth] = useState(currentMonth);
  const [changing, setChanging] = useState(false);
  const [changeAmount, setChangeAmount] = useState("");
  const [changeFrom, setChangeFrom] = useState(currentMonth);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  // Read inside async work, so a hide during a reload stays hidden.
  const shownRef = useRef(false);
  shownRef.current = revealed !== null;

  async function reload() {
    if (shownRef.current) {
      const res = await revealIncomeAction();
      if (res.ok && shownRef.current) setRevealed({ history: res.history, items: res.items });
    }
    router.refresh();
  }

  // A first monthly income saved from the alert's dialog: show it if revealed.
  const firstHasRegular = useRef(hasRegular);
  useEffect(() => {
    if (hasRegular !== firstHasRegular.current) {
      firstHasRegular.current = hasRegular;
      if (shownRef.current) startTransition(reload);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRegular]);

  function toggle() {
    setError(null);
    if (revealed) {
      setRevealed(null);
      setChanging(false);
      setChangeAmount("");
      return;
    }
    startTransition(async () => {
      const res = await revealIncomeAction();
      if (res.ok) setRevealed({ history: res.history, items: res.items });
      else setError(res.error);
    });
  }

  function saveChange(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await saveIncomeAction(changeAmount, changeFrom);
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      setChanging(false);
      setError(null);
      await reload();
    });
  }

  function backToRegular(id: number) {
    setError(null);
    startTransition(async () => {
      const res = await deleteIncomeItemAction(id);
      if (!res.ok) setError(res.error ?? "Something went wrong.");
      await reload();
    });
  }

  function openAdd() {
    const kind = INCOME_KINDS.find((k) => k !== "regular")!;
    setDialog({ initial: { month: revealed ? month : currentMonth, kind, amount: "", note: "" }, lockKind: false });
  }

  const latest = revealed?.history.at(-1);
  const index = months.indexOf(month);
  const own = revealed?.items.find((i) => i.month === month && i.kind === "regular");
  const extras = revealed?.items.filter((i) => i.month === month && i.kind !== "regular") ?? [];

  return (
    <section className="card space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="section-title">Income</h2>
        {canReveal ? (
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={toggle}
            disabled={pending && !revealed}
            aria-pressed={revealed !== null}
            aria-label={revealed ? "Hide income" : "Show income"}
            title={revealed ? "Hide" : "Show"}
          >
            {revealed ? <EyeOffIcon /> : <EyeIcon />}
          </button>
        ) : null}
      </div>

      {!hasRegular ? (
        <div className="alert-info flex flex-wrap items-center justify-between gap-3">
          <span>Add your monthly income to see what you save each month on your Personal page.</span>
          <AddIncomeButton className="btn-primary shrink-0 px-3 py-1.5 text-sm">Add monthly income</AddIncomeButton>
        </div>
      ) : null}

      {error ? <div className="alert-error">{error}</div> : null}

      {!revealed ? (
        canReveal ? (
          <span className="tracking-[0.2em] text-muted" aria-label="Hidden">
            ₹ ••••••
          </span>
        ) : (
          <button type="button" className="btn-secondary" onClick={openAdd}>
            Add income
          </button>
        )
      ) : (
        <>
          {latest ? (
            changing ? (
              <form onSubmit={saveChange} className="space-y-3 rounded-lg border border-ink/10 p-3">
                <div>
                  <label className="label" htmlFor="income-change-amount">
                    Regular income (₹)
                  </label>
                  <input
                    id="income-change-amount"
                    className="input"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={changeAmount}
                    onChange={(e) => {
                      if (isMoneyInput(e.target.value)) setChangeAmount(e.target.value);
                    }}
                    autoFocus
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted">Apply from</span>
                  <MonthPicker months={months} value={changeFrom} onChange={setChangeFrom} label="Apply from" />
                </div>
                <p className="text-xs text-muted">Replaces any later changes, including amounts set for single months.</p>
                <div className="flex gap-2">
                  <button type="submit" className="btn-primary" disabled={pending}>
                    {pending ? "Saving…" : "Save"}
                  </button>
                  <button type="button" className="btn-secondary" disabled={pending} onClick={() => setChanging(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm text-muted">Regular income</span>
                <span className="font-medium">
                  {formatINR(latest.amount)} <span className="text-sm font-normal text-muted">a month</span>
                </span>
                {revealed.history.length > 1 ? (
                  <span className="text-sm text-muted">from {monthLabel(latest.month)}</span>
                ) : null}
                <button
                  type="button"
                  className="btn-secondary ml-auto px-3 py-1.5 text-sm"
                  onClick={() => {
                    setChangeAmount(String(latest.amount));
                    setChangeFrom(currentMonth);
                    setError(null);
                    setChanging(true);
                  }}
                >
                  Change
                </button>
              </div>
            )
          ) : null}

          <div className="space-y-3 border-t border-ink/10 pt-4">
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                className="icon-btn"
                disabled={index >= months.length - 1}
                onClick={() => setMonth(months[index + 1])}
                aria-label="Previous month"
              >
                <ChevronRightIcon className="h-5 w-5 rotate-180" />
              </button>
              <MonthPicker months={months} value={month} onChange={setMonth} label="Month shown" variant="text" align="center" />
              <button
                type="button"
                className="icon-btn"
                disabled={index <= 0}
                onClick={() => setMonth(months[index - 1])}
                aria-label="Next month"
              >
                <ChevronRightIcon />
              </button>
            </div>

            <Row label="Regular" amount={regularForMonth(revealed.history, revealed.items, month)}>
              {own ? (
                <>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-sm"
                    onClick={() =>
                      setDialog({
                        initial: { id: own.id, month, kind: "regular", amount: String(own.amount), note: own.note ?? "" },
                        lockKind: true,
                      })
                    }
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-sm"
                    disabled={pending}
                    onClick={() => backToRegular(own.id)}
                  >
                    Use regular amount
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-secondary px-3 py-1.5 text-sm"
                  onClick={() =>
                    setDialog({ initial: { month, kind: "regular", amount: "", note: "" }, lockKind: true })
                  }
                >
                  Set for this month only
                </button>
              )}
            </Row>

            {extras.map((item) => (
              <Row key={item.id} label={INCOME_KIND_LABELS[item.kind]} note={item.note} amount={item.amount}>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() =>
                    setDialog({
                      initial: { id: item.id, month, kind: item.kind, amount: String(item.amount), note: item.note ?? "" },
                      lockKind: false,
                    })
                  }
                  aria-label={`Edit ${INCOME_KIND_LABELS[item.kind]} entry`}
                  title="Edit"
                >
                  <PencilIcon />
                </button>
              </Row>
            ))}

            <div className="flex items-center justify-between gap-3 border-t border-ink/10 pt-3 font-semibold">
              <span>Total</span>
              <span>{fmt(totalForMonth(revealed.history, revealed.items, month))}</span>
            </div>

            <div className="flex justify-end">
              <button type="button" className="btn-secondary" onClick={openAdd}>
                Add income
              </button>
            </div>
          </div>
        </>
      )}

      {dialog ? (
        <IncomeItemDialog
          months={months}
          initial={dialog.initial}
          lockKind={dialog.lockKind}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setError(null);
            startTransition(reload);
          }}
        />
      ) : null}
    </section>
  );
}

function fmt(n: number | null) {
  return n === null ? "Not set" : formatINR(n);
}

function Row({
  label,
  note,
  amount,
  children,
}: {
  label: string;
  note?: string | null;
  amount: number | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1">
        <div className="text-sm">{label}</div>
        {note ? <div className="truncate text-xs text-muted">{note}</div> : null}
      </div>
      <span className="font-medium">{fmt(amount)}</span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
