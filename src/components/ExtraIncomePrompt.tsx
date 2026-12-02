"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/Modal";
import { IncomeItemDialog } from "@/components/IncomeItemDialog";
import { answerExtraIncomeAction } from "@/lib/actions/income";
import { incomeMonthOptions } from "@/lib/incomeMath";

/** "2025-11" to "November". */
function monthName(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
}

/**
 * Mounted by the app layout once a month, for the month just ended. Skip, Esc
 * and the back gesture record the answer so it is not asked again; so does a
 * saved entry. Cancelling the entry dialog returns here without recording.
 * If recording fails the question still closes for this page view.
 */
export function ExtraIncomePromptHost({ month, currentMonth }: { month: string; currentMonth: string }) {
  const [step, setStep] = useState<"question" | "entry" | "closed">("question");
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function answer() {
    startTransition(async () => {
      try {
        await answerExtraIncomeAction(month);
      } catch {
        // Close anyway; the question may come back on the next page view.
      }
      router.refresh();
      setStep("closed");
    });
  }

  // After a saved entry: close at once so Save cannot be tapped twice, then
  // record the answer in the background.
  function savedEntry() {
    setStep("closed");
    void (async () => {
      try {
        await answerExtraIncomeAction(month);
      } catch {
        // Already closed; the question may come back on the next page view.
      }
      router.refresh();
    })();
  }

  if (step === "closed") return null;

  if (step === "entry") {
    return (
      <IncomeItemDialog
        months={incomeMonthOptions(currentMonth)}
        initial={{ month, kind: "interest", amount: "", note: "" }}
        onClose={() => setStep("question")}
        onSaved={savedEntry}
      />
    );
  }

  return (
    <Modal labelledBy="extra-income-title" dismissible={false} keepOpen={pending} onClose={answer}>
      <div className="modal-pop card w-full space-y-4">
        <div>
          <h2 id="extra-income-title" className="section-title">
            Anything extra come in during {monthName(month)}?
          </h2>
          <p className="mt-1 text-sm text-muted">Interest, a bonus, a gift or returns you booked.</p>
        </div>
        <button type="button" className="btn-primary w-full" disabled={pending} onClick={() => setStep("entry")}>
          Add income
        </button>
        <button type="button" className="btn-secondary w-full" disabled={pending} onClick={answer}>
          Skip
        </button>
      </div>
    </Modal>
  );
}
