"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { XIcon } from "@/components/Icons";
import { Modal } from "@/components/Modal";
import { dismissIncomePromptAction, saveIncomeAction } from "@/lib/actions/income";
import { InfoTip } from "@/components/InfoTip";

/** Digits with an optional decimal point and up to two decimals. */
export function isMoneyInput(v: string): boolean {
  return v === "" || /^\d*\.?\d{0,2}$/.test(v);
}

/**
 * Asks for the monthly income. As a popup (existing users without one) it
 * offers "Remind me later" and "Skip"; opened from the Personal page it only
 * has Cancel. Either way it saves through the same action.
 */
export function IncomeDialog({
  variant,
  onClose,
}: {
  variant: "popup" | "inline";
  onClose: () => void;
}) {
  const [income, setIncome] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const popup = variant === "popup";

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!income.trim()) {
      setError("Enter your monthly income, or choose Skip.");
      return;
    }
    startTransition(async () => {
      const res = await saveIncomeAction(income);
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      router.refresh();
      onClose();
    });
  }

  function dismiss(choice: "later" | "skipped") {
    startTransition(async () => {
      await dismissIncomePromptAction(choice);
      router.refresh();
      onClose();
    });
  }

  return (
    // Esc and the back gesture count as "Remind me later" for the popup,
    // Cancel otherwise; a press outside does nothing. Ignored while saving.
    <Modal
      labelledBy="income-title"
      dismissible={false}
      keepOpen={pending}
      onClose={() => (popup ? dismiss("later") : onClose())}
    >
      <form onSubmit={save} className="modal-pop card w-full space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1">
              <h2 id="income-title" className="section-title">
                What is your monthly income?
              </h2>
              <InfoTip label="why we ask">We use it to show what you save each month after personal spending and your share in groups.</InfoTip>
            </div>
            <p className="mt-1 text-sm text-muted">Your fixed take-home pay.</p>
          </div>
          {!popup ? (
            <button type="button" className="icon-btn shrink-0" onClick={onClose} aria-label="Close">
              <XIcon />
            </button>
          ) : null}
        </div>

        <div>
          <label className="label" htmlFor="income-amount">
            Monthly income (₹)
          </label>
          <input
            id="income-amount"
            className="input"
            type="text"
            inputMode="decimal"
            placeholder="e.g. 50000"
            value={income}
            onChange={(e) => {
              if (isMoneyInput(e.target.value)) setIncome(e.target.value);
              setError(null);
            }}
            data-autofocus
          />
          <p className="mt-1 text-xs text-muted">You can change it any time on your profile.</p>
        </div>

        {error ? <div className="alert-error">{error}</div> : null}

        <button type="submit" className="btn-primary w-full" disabled={pending}>
          {pending ? "Saving…" : "Save income"}
        </button>
        {popup ? (
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-secondary flex-1"
              disabled={pending}
              onClick={() => dismiss("later")}
            >
              Remind me later
            </button>
            <button
              type="button"
              className="btn-secondary flex-1"
              disabled={pending}
              onClick={() => dismiss("skipped")}
            >
              Skip
            </button>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

/** Mounted by the app layout when an existing user should see the popup. */
export function IncomePromptHost() {
  const [open, setOpen] = useState(true);
  return open ? <IncomeDialog variant="popup" onClose={() => setOpen(false)} /> : null;
}

/** Opens the income dialog from anywhere, e.g. the Personal page's reminder. */
export function AddIncomeButton({ className, children }: { className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open ? <IncomeDialog variant="inline" onClose={() => setOpen(false)} /> : null}
    </>
  );
}
