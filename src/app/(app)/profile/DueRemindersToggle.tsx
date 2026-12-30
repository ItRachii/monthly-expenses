"use client";

import { useState, useTransition } from "react";
import { setDueRemindersAction } from "@/lib/actions/profile";
import { InfoTip } from "@/components/InfoTip";

/**
 * The account's switch for card due-date reminders. Off silences both the
 * in-app notification and the push, on every device.
 */
export function DueRemindersToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function toggle() {
    const next = !on;
    setError(null);
    start(async () => {
      const res = await setDueRemindersAction(next);
      if (res.ok) setOn(next);
      else setError("Could not save that. Try again.");
    });
  }

  return (
    <section className="card space-y-2">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-1">
          <h2 id="due-reminders-label" className="section-title">
            Card due reminders
          </h2>
          <InfoTip label="card due reminders">A reminder three days before a card bill is due.</InfoTip>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="due-reminders-label"
          disabled={pending}
          onClick={toggle}
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition disabled:opacity-50 ${on ? "bg-primary" : "bg-ink/20"}`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-6" : "translate-x-1"}`} />
          <span className="sr-only">{on ? "On" : "Off"}</span>
        </button>
      </div>
      {error ? (
        <div className="alert-error" role="alert">
          {error}
        </div>
      ) : null}
    </section>
  );
}
