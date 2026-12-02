"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteLoanAction, renameLoanAction } from "@/lib/actions/cards";
import type { LoanView } from "@/lib/loans";
import { statusOf, type LedgerLine } from "@/lib/statements/ledger";
import { PencilIcon } from "@/components/Icons";
import { formatINR, monthLabel, shortDate as dayLabel } from "@/lib/format";
import { StatusPill } from "./SpendRow";

/** The EMIs tab: one block per loan, active first, ended ones collapsed. */
export function Emis({ loans, looseLines }: { loans: LoanView[]; looseLines: LedgerLine[] }) {
  if (loans.length === 0 && looseLines.length === 0) {
    return <p className="text-sm text-muted">No EMIs yet. They appear here when a statement with instalments is imported.</p>;
  }
  const active = loans.filter((l) => l.progress.active);
  const ended = loans.filter((l) => !l.progress.active);
  const monthly = active.reduce((s, l) => s + l.progress.monthly, 0);

  return (
    <div className="space-y-4">
      {loans.length > 0 ? (
        <p className="text-sm font-medium">
          {active.length === 0 ? "No active EMIs" : `${active.length} active EMI${active.length === 1 ? "" : "s"} · ${formatINR(monthly)} a month`}
        </p>
      ) : null}
      {active.map((l) => (
        <LoanBlock key={l.loanKey} loan={l} />
      ))}
      {ended.length > 0 ? (
        <details>
          <summary className="cursor-pointer select-none text-sm font-medium">Ended ({ended.length})</summary>
          <div className="mt-3 space-y-3">
            {ended.map((l) => (
              <LoanBlock key={l.loanKey} loan={l} />
            ))}
          </div>
        </details>
      ) : null}
      {looseLines.length > 0 ? (
        <section className="space-y-2">
          <h2 className="section-title">Other EMI charges</h2>
          <p className="text-xs text-muted">These rows print no loan number, so they cannot be tied to a loan.</p>
          <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10">
            {looseLines.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-medium [overflow-wrap:anywhere]">{l.description}</div>
                  <div className="text-xs text-muted">{dayLabel(l.date)}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold tabular-nums">
                    {l.credit ? "+" : ""}
                    {formatINR(l.amount)}
                  </span>
                  <StatusPill status={statusOf(l)} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** The loan's name as text, with a pencil that turns it into an input. */
function LoanName({ loan }: { loan: LoanView }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(loan.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  // Escape sets this so the blur that follows does not save.
  const cancelled = useRef(false);
  // Enter saves, then the blur of the disabled input must not save again.
  const inFlight = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLSpanElement>(null);

  // After a failed save the input is enabled again: put the cursor back in it.
  useEffect(() => {
    if (editing && !saving && error) inputRef.current?.focus();
  }, [editing, saving, error]);

  const cancel = () => {
    cancelled.current = true;
    setValue(loan.name);
    setEditing(false);
    setError(null);
  };

  const save = () => {
    if (saving || inFlight.current || cancelled.current) return;
    const next = value.trim();
    if (next === loan.name) {
      setEditing(false);
      setError(null);
      return;
    }
    inFlight.current = true;
    startTransition(async () => {
      const res = await renameLoanAction(loan.loanKey, next).catch(() => null);
      inFlight.current = false;
      if (!res?.ok) {
        setError(res?.error ?? "Something went wrong.");
        return;
      }
      setEditing(false);
      setError(null);
      router.refresh();
    });
  };

  // The two modes are keyed apart: sharing elements would turn the pencil
  // into Cancel, whose blur then closed the editor as it opened.
  if (!editing) {
    return (
      <span key="view" className="inline-flex items-center gap-1">
        <span className="font-semibold">{loan.name}</span>
        <button
          type="button"
          className="rounded p-1 text-muted hover:text-ink"
          aria-label="Rename loan"
          onClick={() => {
            setValue(loan.name);
            setError(null);
            cancelled.current = false;
            setEditing(true);
          }}
        >
          <PencilIcon className="h-4 w-4" />
        </button>
      </span>
    );
  }
  return (
    <span key="edit" ref={editorRef} className="inline-block">
      <input
        ref={inputRef}
        className="input w-56 max-w-full"
        aria-label="Loan name"
        maxLength={40}
        autoFocus
        value={value}
        disabled={saving}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            cancel();
          }
        }}
        onBlur={(e) => {
          // Moving to Cancel keeps the editor open; Cancel decides what happens.
          if (e.relatedTarget === cancelRef.current) return;
          save();
        }}
      />
      <button
        ref={cancelRef}
        type="button"
        className="btn-secondary ml-2 px-3 py-1 text-xs"
        disabled={saving}
        // Keep focus in the input so its blur does not save before the click.
        onMouseDown={(e) => e.preventDefault()}
        onClick={cancel}
        // Leaving Cancel for anywhere outside the editor abandons the edit.
        onBlur={(e) => {
          if (!editorRef.current?.contains(e.relatedTarget as Node | null)) cancel();
        }}
      >
        Cancel
      </button>
      {error ? (
        <span className="alert-error mt-1 block" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}

function LoanBlock({ loan }: { loan: LoanView }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = loan.progress;
  const pendingGst = loan.instalments.filter((i) => i.gst === null).length;
  const last = loan.instalments[loan.instalments.length - 1];

  const where = [loan.card, loan.loanLast4 ? `loan ••${loan.loanLast4}` : null, loan.type].filter(Boolean).join(" · ");
  const when = p.active ? (p.endsOn ? `ends ${monthLabel(p.endsOn)}` : null) : last ? `ended ${monthLabel(last.date.slice(0, 7))}` : null;
  const progress = [`Instalment ${p.paidCount}${p.tenure !== null ? ` of ${p.tenure}` : ""}`, when, `${formatINR(p.monthly)} a month`]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="card space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <LoanName loan={loan} />
        {where ? <span className="text-sm text-muted">{where}</span> : null}
      </div>
      <p className="text-sm">{progress}</p>
      <p className="text-sm text-muted">
        Paid {formatINR(p.paid.total)}: principal {formatINR(p.paid.principal)} · interest {formatINR(p.paid.interest)}
        {p.paid.gst === 0 && pendingGst > 0 ? "" : ` · GST ${formatINR(p.paid.gst)}`}
      </p>
      {loan.principalOutstanding !== null || pendingGst > 0 ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          {loan.principalOutstanding !== null ? <span>Outstanding {formatINR(loan.principalOutstanding)}</span> : null}
          {pendingGst > 0 ? <span className="pill">GST pending on {pendingGst}</span> : null}
        </div>
      ) : null}
      <details>
        <summary className="cursor-pointer select-none text-sm">
          {loan.instalments.length} instalment{loan.instalments.length === 1 ? "" : "s"}
        </summary>
        <div className="mt-3 space-y-3">
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Billed</th>
                  <th className="text-right">Principal</th>
                  <th className="text-right">Interest</th>
                  <th className="text-right">GST</th>
                  <th className="text-right">Total</th>
                  <th>GST billed in</th>
                  <th>Where it went</th>
                </tr>
              </thead>
              <tbody>
                {loan.instalments.map((i) => (
                  <tr key={i.id}>
                    <td className="font-medium">{i.instalmentNo ?? ""}</td>
                    <td className="whitespace-nowrap">
                      {dayLabel(i.date)} <span className="text-muted">({monthLabel(i.period)})</span>
                    </td>
                    <td className="whitespace-nowrap text-right">{formatINR(i.principal)}</td>
                    <td className="whitespace-nowrap text-right">{formatINR(i.interest)}</td>
                    <td className="whitespace-nowrap text-right">{i.gst === null ? <span className="text-muted">pending</span> : formatINR(i.gst)}</td>
                    <td className="whitespace-nowrap text-right font-semibold">{formatINR(i.principal + i.interest + (i.gst ?? 0))}</td>
                    <td className="whitespace-nowrap">{i.gstPeriod ? monthLabel(i.gstPeriod) : <span className="text-muted">not yet</span>}</td>
                    <td className="whitespace-nowrap">{i.status ? <StatusPill status={i.status} /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">
            Total is what the instalment really cost once its GST arrived. A pending GST usually turns up in the next statement.
          </p>
          {!confirm ? (
            <button
              type="button"
              className="btn-danger px-3 py-2.5 text-xs"
              onClick={() => {
                setError(null);
                setConfirm(true);
              }}
            >
              Forget this loan
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted">Remove every recorded instalment of this loan?</span>
              <button
                type="button"
                className="btn-danger px-3 py-1 text-xs"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  startTransition(async () => {
                    const res = await deleteLoanAction(loan.loanKey).catch(() => null);
                    if (!res?.ok) setError(res?.error ?? "Something went wrong.");
                    router.refresh();
                  });
                }}
              >
                Yes, forget
              </button>
              <button
                type="button"
                className="btn-secondary px-3 py-1 text-xs"
                onClick={() => {
                  setConfirm(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
              {error ? (
                <div className="alert-error basis-full" role="alert">
                  {error}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
