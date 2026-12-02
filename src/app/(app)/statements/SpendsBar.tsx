"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { formatINR } from "@/lib/format";

/** The bar over the bottom of the screen while rows are ticked. */
export function SpendsBar({
  count,
  sum,
  dest,
  destinations,
  pending,
  onDest,
  onAdd,
  onNewCategory,
  onMarkNotMine,
}: {
  count: number;
  sum: number;
  dest: string;
  destinations: { id: string; name: string }[];
  pending: boolean;
  onDest: (id: string) => void;
  onAdd: () => void;
  onNewCategory: () => void;
  onMarkNotMine: () => void;
}) {
  return (
    <div className="card flex flex-wrap items-center gap-x-3 gap-y-2 p-3 shadow-xl shadow-black/30" data-spends-bar>
      <span className="text-sm font-semibold tabular-nums" aria-live="polite">
        {count} selected · {formatINR(sum)}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:justify-end">
        <label className="flex min-w-0 items-center gap-2 text-sm">
          <span className="shrink-0 text-muted">Add to</span>
          <select className="select w-auto min-w-0 max-w-[11rem] py-1.5" value={dest} disabled={pending} onChange={(e) => onDest(e.target.value)}>
            {destinations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-primary py-1.5" disabled={pending} onClick={onAdd}>
          {pending ? "Saving…" : "Add"}
        </button>
        <button type="button" className="chip-btn" disabled={pending} onClick={onNewCategory}>
          New category
        </button>
        <button type="button" className="chip-btn" disabled={pending} onClick={onMarkNotMine}>
          Mark not mine
        </button>
      </div>
    </div>
  );
}

/** Asks who the ticked rows were for, once for the lot. Names used before are offered. */
export function NotMineDialog({
  count,
  suggestions,
  pending,
  error,
  onSave,
  onClose,
}: {
  count: number;
  suggestions: string[];
  pending: boolean;
  error: string | null;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const ok = name.trim().length > 0;
  return (
    <Modal width="24rem" labelledBy="not-mine-title" keepOpen={pending} onClose={onClose}>
      <form
        className="modal-pop card w-full space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onSave(name.trim());
        }}
      >
        <h2 id="not-mine-title" className="section-title">
          Who {count === 1 ? "was this" : "were these"} for?
        </h2>
        <div className="space-y-2">
          <label className="label" htmlFor="not-mine-name">
            Name
          </label>
          <input
            id="not-mine-name"
            className="input"
            data-autofocus
            maxLength={40}
            placeholder="e.g. Dad"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {suggestions.length > 0 ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Names used before">
              {suggestions.map((s) => (
                <button key={s} type="button" className="chip-btn" onClick={() => setName(s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : null}
          <p className="text-xs text-muted">Not mine rows stay out of your own spending.</p>
        </div>
        {error ? (
          <div className="alert-error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={pending} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!ok || pending}>
            {pending ? "Saving…" : `Mark ${count} row${count === 1 ? "" : "s"}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
