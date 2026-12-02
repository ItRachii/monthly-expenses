"use client";

import Link from "next/link";
import { useState } from "react";
import { canSelect, statusOf, type LedgerLine, type LineStatus } from "@/lib/statements/ledger";
import { CategorySelect } from "@/components/CategorySelect";
import { DateBadge } from "@/components/DateBadge";
import { PendingFlagNote } from "@/components/PendingFlag";
import { AlertTriangleIcon } from "@/components/Icons";
import { formatINR } from "@/lib/format";
import { RowDetails } from "./parts";

/** Where a line went: Personal and group pills open that page. */
export function StatusPill({ status }: { status: LineStatus }) {
  switch (status.kind) {
    case "credit":
      return null;
    case "personal":
      return (
        <Link href="/g/personal" className="pill whitespace-nowrap border-positive/30 bg-positive/10 text-positive hover:bg-positive/15">
          Personal
        </Link>
      );
    case "group":
      return (
        <Link href={`/g/${encodeURIComponent(status.id)}`} className="pill inline-block max-w-[10rem] truncate align-bottom border-primary/30 bg-primary/15 text-primary-light hover:bg-primary/20" title={status.name}>
          {status.name}
        </Link>
      );
    case "notMine":
      return (
        <span className="pill inline-block max-w-[12rem] truncate align-bottom text-muted" title={`Not mine · ${status.for}`}>
          Not mine · {status.for}
        </span>
      );
    case "notAdded":
      return <span className="pill whitespace-nowrap border-warning/30 bg-warning/10 text-warning">Not added</span>;
  }
}

/**
 * One statement line: tick box when it can be added, date, description with
 * its tags, category, amount and where it went. Opens to its details.
 */
export function SpendRow({
  line,
  loanName,
  gstReason,
  statement,
  ticked,
  onTick,
  open,
  onToggle,
  category,
  categories,
  onCategory,
  pending,
  onTakeBack,
  onClearMark,
}: {
  line: LedgerLine;
  loanName: string | null;
  gstReason: string | null;
  statement: string | null;
  ticked: boolean;
  onTick: (on: boolean) => void;
  open: boolean;
  onToggle: () => void;
  category: string;
  categories: string[];
  onCategory: (c: string) => void;
  pending: boolean;
  onTakeBack: () => void;
  onClearMark: () => void;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const status = statusOf(line);
  const tickable = canSelect(line);
  const emiTag =
    line.kind === "emi"
      ? [line.instalment ? `EMI ${line.instalment}` : "EMI", loanName ?? (line.loanLast4 ? `loan ••${line.loanLast4}` : null)].filter(Boolean).join(" · ")
      : null;

  return (
    <li className={`px-3 py-2.5 ${line.credit ? "text-ink/50" : ""} ${ticked ? "bg-primary/[0.06]" : ""}`} data-line={line.id}>
      <div className="flex items-start gap-3">
        <div className="flex w-5 shrink-0 justify-center pt-2.5">
          {tickable ? (
            <input
              type="checkbox"
              className="h-4 w-4 cursor-pointer"
              aria-label={`Select ${line.description}`}
              checked={ticked}
              onChange={(e) => onTick(e.target.checked)}
            />
          ) : null}
        </div>
        <DateBadge iso={line.date} />
        <div className="min-w-0 flex-1">
          <button type="button" className="block w-full text-left text-sm font-medium [overflow-wrap:anywhere] hover:underline" aria-expanded={open} onClick={onToggle}>
            {line.description}
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {line.kind === "international" ? <span className="pill">Intl</span> : null}
            {emiTag ? <span className="pill">{emiTag}</span> : null}
            {line.gstPending ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-warning hover:bg-amber-500/15"
                title={gstReason ?? undefined}
                aria-expanded={noteOpen}
                data-gst-pending
                onClick={() => setNoteOpen((o) => !o)}
              >
                <AlertTriangleIcon className="h-3 w-3 shrink-0" />
                GST pending
              </button>
            ) : null}
            {line.credit ? null : tickable ? (
              <div className="w-44 max-w-full text-sm text-ink">
                <CategorySelect categories={categories} value={category} onChange={onCategory} />
              </div>
            ) : (
              <span>{line.category || "Uncategorised"}</span>
            )}
          </div>
          {noteOpen && gstReason ? <PendingFlagNote reason={gstReason} /> : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-sm font-semibold tabular-nums">
            {line.credit ? "+" : ""}
            {formatINR(line.amount)}
          </span>
          <StatusPill status={status} />
        </div>
      </div>
      {open ? (
        <div className="mt-3 rounded-lg border border-ink/10 p-3 sm:ml-8">
          <RowDetails line={line} loanName={loanName} statement={statement}>
            {line.expense && line.expense.canEdit ? (
              <div className="space-y-1">
                <button type="button" className="btn-secondary" disabled={pending} onClick={onTakeBack}>
                  Take back
                </button>
                <p className="text-xs text-muted">
                  {line.linked ? "Removes the link. The expense stays as you entered it." : "Deletes the expense. The row goes back to Not added."}
                </p>
              </div>
            ) : line.expense ? (
              <p className="text-xs text-muted">You can no longer change this expense, so it cannot be taken back here.</p>
            ) : status.kind === "notMine" ? (
              <button type="button" className="btn-secondary" disabled={pending} onClick={onClearMark}>
                Clear mark
              </button>
            ) : null}
          </RowDetails>
        </div>
      ) : null}
    </li>
  );
}
