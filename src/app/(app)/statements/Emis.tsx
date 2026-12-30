"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteLoanAction, renameLoanAction, setLoanTenureAction } from "@/lib/actions/cards";
import type { LoanView } from "@/lib/loans";
import { loanBarFraction, sharedStatus, statusOf, type LedgerLine } from "@/lib/statements/ledger";
import { PencilIcon } from "@/components/Icons";
import { formatINR, monthLabel, round2, shortDate as dayLabel } from "@/lib/format";
import { StatusPill } from "./SpendRow";
import { InfoTip } from "@/components/InfoTip";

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
          <div className="flex items-center gap-1">
            <h2 className="section-title">Other EMI charges</h2>
            <InfoTip label="other EMI charges">These rows print no loan number, so they cannot be tied to a loan.</InfoTip>
          </div>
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
  const fraction = loanBarFraction({ paidCount: p.paidCount, tenure: p.tenure, principalPaid: p.paid.principal, outstanding: loan.principalOutstanding });
  const went = sharedStatus([...loan.instalments.map((i) => i.status), ...loan.fees.map((f) => f.status)]);
  const feeTotal = round2(loan.fees.reduce((s, f) => s + f.fee, 0));
  const feeGst = round2(loan.fees.reduce((s, f) => s + f.gst, 0));
  const paidAll = round2(p.paid.total + feeTotal + feeGst);
  const endedOn = last ? monthLabel(last.date.slice(0, 7)) : null;
  const step = [`Instalment ${p.paidCount}${p.tenure !== null ? ` of ${p.tenure}` : ""}`, p.endsOn ? `ends ${monthLabel(p.endsOn)}` : null].filter(Boolean).join(" · ");

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <LoanName loan={loan} />
        {where ? <span className="text-sm text-muted">{where}</span> : null}
        <span className="ml-auto flex flex-wrap gap-2">
          {pendingGst > 0 ? <span className="pill whitespace-nowrap border-warning/30 bg-warning/10 text-warning">GST pending on {pendingGst}</span> : null}
          {!p.active && endedOn ? <span className="pill whitespace-nowrap">Ended {endedOn}</span> : null}
        </span>
      </div>

      {p.active ? (
        <>
          <div className="space-y-2">
            <ProgressBar fraction={fraction} />
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
              <span className="text-muted">
                {step}
                <TenureSetter loan={loan} known={p.tenure !== null} />
              </span>
              <span className="font-medium tabular-nums">{formatINR(p.monthly)} a month</span>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
            <Figure label="Paid so far" value={formatINR(paidAll)} />
            <Figure label="Principal" value={formatINR(p.paid.principal)} />
            <Figure label="Interest" value={formatINR(p.paid.interest)} />
            <Figure label="GST" value={formatINR(round2(p.paid.gst + feeGst))} />
            <Figure label="Processing fee" value={loan.fees.length > 0 ? formatINR(feeTotal) : null} empty="None found" />
            <Figure label="Outstanding" value={loan.principalOutstanding !== null ? formatINR(loan.principalOutstanding) : null} />
          </dl>
        </>
      ) : (
        <p className="text-sm text-muted">
          {p.paidCount}
          {p.tenure !== null ? ` of ${p.tenure}` : ""} paid · {formatINR(paidAll)} in total
        </p>
      )}

      <details open={p.active}>
        <summary className="cursor-pointer select-none border-t border-ink/10 pt-3 text-sm">
          {loan.instalments.length} instalment{loan.instalments.length === 1 ? "" : "s"}
          {loan.fees.length > 0 ? ` and the processing fee` : ""}
          {went ? (
            <>
              {" · all added to "}
              <StatusPill status={went} />
            </>
          ) : null}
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
                  <th className="text-right">GST on interest</th>
                  <th className="text-right">Processing fee</th>
                  <th className="text-right">GST on fee</th>
                  <th className="text-right">Total</th>
                  <th>GST billed in</th>
                  <th>Where it went</th>
                </tr>
              </thead>
              <tbody>
                {loan.fees.map((f) => (
                  <tr key={`fee-${f.id}`}>
                    <td className="font-medium text-muted">Fee</td>
                    <td className="whitespace-nowrap">{dayLabel(f.date)}</td>
                    <td />
                    <td />
                    <td />
                    <td className="whitespace-nowrap text-right">{formatINR(f.fee)}</td>
                    <td className="whitespace-nowrap text-right">{formatINR(f.gst)}</td>
                    <td className="whitespace-nowrap text-right font-semibold">{formatINR(f.fee + f.gst)}</td>
                    <td className="whitespace-nowrap">{monthLabel(f.date.slice(0, 7))}</td>
                    <td className="whitespace-nowrap">
                      <StatusPill status={f.status} />
                    </td>
                  </tr>
                ))}
                {loan.instalments.map((i) => (
                  <tr key={i.id}>
                    <td className="font-medium">{i.instalmentNo ?? ""}</td>
                    <td className="whitespace-nowrap">
                      {dayLabel(i.date)} <span className="text-muted">({monthLabel(i.period)})</span>
                    </td>
                    <td className="whitespace-nowrap text-right">{formatINR(i.principal)}</td>
                    <td className="whitespace-nowrap text-right">{formatINR(i.interest)}</td>
                    <td className="whitespace-nowrap text-right">{i.gst === null ? <span className="text-muted">pending</span> : formatINR(i.gst)}</td>
                    <td />
                    <td />
                    <td className="whitespace-nowrap text-right font-semibold">{formatINR(i.principal + i.interest + (i.gst ?? 0))}</td>
                    <td className="whitespace-nowrap">{i.gstPeriod ? monthLabel(i.gstPeriod) : <span className="text-muted">not yet</span>}</td>
                    <td className="whitespace-nowrap">{i.status ? <StatusPill status={i.status} /> : null}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td colSpan={2}>Paid so far</td>
                  <td className="whitespace-nowrap text-right">{formatINR(p.paid.principal)}</td>
                  <td className="whitespace-nowrap text-right">{formatINR(p.paid.interest)}</td>
                  <td className="whitespace-nowrap text-right">{formatINR(p.paid.gst)}</td>
                  <td className="whitespace-nowrap text-right">{formatINR(feeTotal)}</td>
                  <td className="whitespace-nowrap text-right">{formatINR(feeGst)}</td>
                  <td className="whitespace-nowrap text-right">{formatINR(paidAll)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="flex items-center gap-1 text-xs text-muted">
            <p>{loan.fees.length > 0 ? "How these totals are worked out" : "No processing fee was found for this loan."}</p>
            <InfoTip label="these totals">
              Each total is what that month really cost once its GST arrived. A pending GST usually turns up in the next statement.
              {loan.fees.length > 0
                ? " The processing fee and its GST were billed once, when the loan was booked."
                : " A processing fee is matched to the loan that starts within 45 days after it, on the same card."}
            </InfoTip>
          </div>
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

/** How far through a loan is, when there is a length or an outstanding figure to measure against. */
function ProgressBar({ fraction }: { fraction: number | null }) {
  if (fraction === null) return null;
  const pct = Math.round(fraction * 100);
  return (
    <div className="h-2 overflow-hidden rounded-full bg-ink/10" role="progressbar" aria-label="Paid off" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  );
}

function Figure({ label, value, empty = "Not shown" }: { label: string; value: string | null; empty?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-semibold tabular-nums">{value ?? <span className="font-normal text-muted">{empty}</span>}</dd>
    </div>
  );
}

/**
 * Sets how many monthly instalments a loan has, for statements that do not
 * print it. Without it the loan has no end date, and no progress bar unless
 * the statement shows what is outstanding.
 */
function TenureSetter({ loan, known }: { loan: LoanView; known: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [months, setMonths] = useState(loan.tenureMonths !== null ? String(loan.tenureMonths) : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <>
        {known ? " · " : <span className="block text-xs">The statement does not show this loan&rsquo;s length. </span>}
        <button
          type="button"
          className="text-xs link"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          {known ? "Change length" : "Set length"}
        </button>
      </>
    );
  }
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await setLoanTenureAction(loan.loanKey, months).catch(() => null);
          if (!res?.ok) {
            setError(res?.error ?? "Something went wrong.");
            return;
          }
          setOpen(false);
          router.refresh();
        });
      }}
    >
      <label className="text-sm text-ink" htmlFor={`tenure-${loan.loanKey}`}>
        Number of monthly instalments
      </label>
      <input
        id={`tenure-${loan.loanKey}`}
        className="input w-20"
        inputMode="numeric"
        value={months}
        onChange={(e) => {
          if (/^\d{0,3}$/.test(e.target.value)) setMonths(e.target.value);
          setError(null);
        }}
        placeholder="12"
        autoFocus
      />
      <button type="submit" className="btn-primary px-3 py-1.5 text-xs" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
      <button type="button" className="btn-secondary px-3 py-1.5 text-xs" disabled={pending} onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error ? (
        <span className="alert-error basis-full" role="alert">
          {error}
        </span>
      ) : null}
    </form>
  );
}
