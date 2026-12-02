"use client";

import { useState, useTransition } from "react";
import { XIcon } from "@/components/Icons";
import { Modal } from "@/components/Modal";
import { MonthPicker } from "@/components/MonthPicker";
import { isMoneyInput } from "@/components/IncomePrompt";
import { addIncomeItemAction, deleteIncomeItemAction, updateIncomeItemAction } from "@/lib/actions/income";
import { INCOME_KINDS, INCOME_KIND_LABELS, type IncomeKind } from "@/lib/incomeMath";

/**
 * Adds or edits one dated income entry. With an id it edits and offers
 * Delete. lockKind fixes the type to a month's own regular amount, which is
 * otherwise not offered. onSaved runs after a save or delete; the parent
 * closes the dialog and reloads what it shows.
 */
export function IncomeItemDialog({
  months,
  initial,
  lockKind = false,
  onClose,
  onSaved,
}: {
  months: string[];
  initial: { id?: number; month: string; kind: IncomeKind; amount: string; note: string };
  lockKind?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<IncomeKind>(initial.kind);
  const [amount, setAmount] = useState(initial.amount);
  const [month, setMonth] = useState(initial.month);
  const [note, setNote] = useState(initial.note);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const editing = initial.id !== undefined;
  const kinds = INCOME_KINDS.filter((k) => lockKind || k !== "regular");

  function save(e: React.FormEvent) {
    e.preventDefault();
    const input = { month, kind, amount, note };
    startTransition(async () => {
      const res = editing
        ? await updateIncomeItemAction(initial.id!, input)
        : await addIncomeItemAction(input);
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      onSaved();
    });
  }

  function remove() {
    startTransition(async () => {
      const res = await deleteIncomeItemAction(initial.id!);
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        setConfirmDelete(false);
        return;
      }
      onSaved();
    });
  }

  const title = editing ? "Edit income" : lockKind ? "Set for this month only" : "Add income";

  return (
    <Modal labelledBy="income-item-title" dismissible={false} keepOpen={pending} onClose={onClose}>
      <form onSubmit={save} className="modal-pop card w-full space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h2 id="income-item-title" className="section-title">
            {title}
          </h2>
          <button type="button" className="icon-btn shrink-0" onClick={onClose} aria-label="Close">
            <XIcon />
          </button>
        </div>

        <div>
          <label className="label" htmlFor="income-item-kind">
            Type
          </label>
          <select
            id="income-item-kind"
            className="select"
            value={kind}
            disabled={lockKind}
            onChange={(e) => setKind(e.target.value as IncomeKind)}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {INCOME_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="income-item-amount">
            Amount (₹)
          </label>
          <input
            id="income-item-amount"
            className="input"
            type="text"
            inputMode="decimal"
            placeholder="e.g. 5000"
            autoComplete="off"
            value={amount}
            onChange={(e) => {
              if (isMoneyInput(e.target.value)) setAmount(e.target.value);
              setError(null);
            }}
            data-autofocus
          />
        </div>

        <div>
          <span className="label">Month</span>
          {/* Opens in place: the popup would clip a calendar laid over it. */}
          <MonthPicker months={months} value={month} onChange={setMonth} inline />
        </div>

        <div>
          <label className="label" htmlFor="income-item-note">
            Note
          </label>
          <input
            id="income-item-note"
            className="input"
            type="text"
            placeholder="Optional"
            maxLength={60}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {error ? <div className="alert-error">{error}</div> : null}

        <button type="submit" className="btn-primary w-full" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>

        {editing ? (
          confirmDelete ? (
            <div className="space-y-2">
              <div className="alert-warning">Delete this entry? This cannot be undone.</div>
              <div className="flex gap-2">
                <button type="button" className="btn-danger flex-1" disabled={pending} onClick={remove}>
                  Yes, delete
                </button>
                <button
                  type="button"
                  className="btn-secondary flex-1"
                  disabled={pending}
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-secondary w-full"
              disabled={pending}
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </button>
          )
        ) : null}
      </form>
    </Modal>
  );
}
