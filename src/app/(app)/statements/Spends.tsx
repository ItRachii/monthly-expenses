"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  canSelect,
  filterLines,
  ledgerTotals,
  statusOf,
  type LedgerFilter,
  type LedgerLine,
} from "@/lib/statements/ledger";
import type { RowKind } from "@/lib/statements/types";
import { addLinesAction, clearNotMineAction, linkLineAction, markNotMineAction, takeBackLineAction } from "@/lib/actions/statements";
import { getAddSetupAction } from "@/lib/actions/expenses";
import { Modal } from "@/components/Modal";
import { CreditCardIcon, SearchIcon, XIcon } from "@/components/Icons";
import { formatINR, monthKey } from "@/lib/format";
import { MonthPicker } from "@/components/MonthPicker";
import { monthsThrough } from "@/lib/monthGrid";
import { DuplicatesDialog, NewCategoryDialog, type DuplicateItem } from "./parts";
import { SpendRow, SpendTableRow } from "./SpendRow";
import { ActiveFilters, FilterHeader, SelectAllCheckbox, SortHeader, Th, sortRows, useSort } from "@/components/table/Table";

type SpendSort = "date" | "item" | "category" | "amount";
const categoryName = (l: LedgerLine) => l.category || "Uncategorised";
import { NotMineDialog, SpendsBar } from "./SpendsBar";
import { StatementVerdict } from "./StatementVerdict";
import type { StatementReview } from "@/lib/cardReviewData";

export type SpendsStatus = "all" | "personal" | "notMine" | "notAdded";

type Outcome = { ok: boolean; error?: string };

const KINDS: { id: RowKind | "all"; label: string }[] = [
  { id: "all", label: "All kinds" },
  { id: "domestic", label: "Domestic" },
  { id: "international", label: "International" },
  { id: "emi", label: "EMI" },
];

const chip = (on: boolean) => `chip-btn ${on ? "border-primary/40 bg-primary/10" : ""}`;

/**
 * Every card spend of one year, or of one statement: filter, see where each
 * went, and send Not-added rows to Personal or a group, or mark them Not mine.
 */
export function Spends({
  lines,
  cards,
  groups,
  loanNames,
  gstReasons,
  statementLabels,
  year,
  years,
  statement,
  initialStatus,
  initialCard,
  initialMonth,
  already,
  hasStatements,
  review,
}: {
  lines: LedgerLine[];
  cards: { id: string; label: string }[];
  /** The groups the owner is in: where rows can be added. */
  groups: { id: string; name: string }[];
  loanNames: Record<string, string>;
  gstReasons: Record<number, string>;
  statementLabels: Record<number, string>;
  year: string;
  years: string[];
  /** One statement's rows, whatever their dates, instead of a year. */
  statement: number | null;
  initialStatus: SpendsStatus;
  initialCard: string | null;
  /** "MM" to open on one month of the year, from a pick in another year. */
  initialMonth: string | null;
  /** Rows a fresh import found already on file. */
  already: number | null;
  hasStatements: boolean;
  /** The named statement's budget and limit figures, shown above its rows. */
  review: { review: StatementReview; label: string } | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<LedgerFilter>({ cardId: initialCard, month: initialMonth, status: initialStatus, kind: "all", search: "" });
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [cats, setCats] = useState<Record<number, string>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [dest, setDest] = useState("personal");
  const [categories, setCategories] = useState<string[]>([]);
  const [dups, setDups] = useState<{ dest: string; destName: string; items: DuplicateItem[] } | null>(null);
  const [asking, setAsking] = useState<"notMine" | "category" | null>(null);
  const [confirmTake, setConfirmTake] = useState<LedgerLine | null>(null);
  const [alreadyNote, setAlreadyNote] = useState(already);

  // The note shows once: a reload does not bring it back.
  useEffect(() => {
    if (already === null) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("already");
    window.history.replaceState(null, "", url);
  }, [already]);

  // Categories follow the destination, as on Add expense.
  useEffect(() => {
    let live = true;
    getAddSetupAction(dest)
      .then((r) => {
        if (live && r.ok) setCategories(r.setup.categories);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [dest]);

  const destinations = useMemo(() => [{ id: "personal", name: "Personal" }, ...groups], [groups]);
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  // Sorting and the category filter work like the group expense table's.
  const [sort, onSort] = useSort<SpendSort>({ key: "date", dir: "desc" }, ["date", "amount"]);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const categoryOptions = useMemo(
    () => [...new Set(lines.filter((l) => !l.credit).map(categoryName))].sort((a, b) => a.localeCompare(b)).map((c) => ({ value: c, label: c })),
    [lines],
  );
  const filtered = useMemo(
    () => filterLines(lines, filter).filter((l) => categoryFilter === null || (!l.credit && categoryName(l) === categoryFilter)),
    [lines, filter, categoryFilter],
  );
  const sorted = useMemo(
    () =>
      sortRows(filtered, sort, (l, key) =>
        key === "date" ? `${l.date}|${String(l.id).padStart(10, "0")}` : key === "item" ? l.description : key === "category" ? categoryName(l) : l.credit ? -l.amount : l.amount,
      ),
    [filtered, sort],
  );
  const cardLabel = useMemo(() => new Map(cards.map((c) => [c.id, c.label])), [cards]);
  const totals = useMemo(() => ledgerTotals(filtered), [filtered]);
  const tickable = useMemo(() => filtered.filter(canSelect), [filtered]);
  // Only rows on show and still Not added count as ticked.
  const selected = tickable.filter((l) => ticked.has(l.id));
  const selectedSum = selected.reduce((s, l) => s + l.amount, 0);
  // The calendar offers every month of the years on file, up to this one.
  const pickable = useMemo(() => monthsThrough(years, monthKey(new Date())), [years]);
  const groupsInData = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of lines) {
      const s = statusOf(l);
      if (s.kind === "group") m.set(s.id, s.name);
    }
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [lines]);
  const notMineNames = useMemo(
    () => [...new Set(lines.map((l) => l.notMineFor).filter((n): n is string => !!n))].sort((a, b) => a.localeCompare(b)),
    [lines],
  );
  const set = (patch: Partial<LedgerFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const categoryOf = (l: LedgerLine) => cats[l.id] ?? l.category;

  /** Runs one action; on success clears the ticks and reloads the rows. */
  function run(fn: () => Promise<Outcome>, after?: () => void) {
    setError(null);
    start(async () => {
      const res = await fn().catch((): Outcome => ({ ok: false, error: "Could not reach the server. Try again." }));
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      setTicked(new Set());
      after?.();
      router.refresh();
    });
  }

  /** Reloads with a new year, or without the statement, keeping the card and status. */
  /** A pick from the calendar: a whole year, or one month, in this year or another. */
  function pickPeriod(v: string) {
    const [y, m] = v.split("-");
    if (y !== year) go(y, m ?? null);
    else set({ month: m ?? null });
  }

  function go(nextYear: string | null, month: string | null = null) {
    const p = new URLSearchParams();
    // Spends is not the default tab once a statement exists: name it.
    p.set("tab", "spends");
    if (nextYear) p.set("year", nextYear);
    if (month) p.set("month", month);
    if (filter.cardId) p.set("card", filter.cardId);
    if (typeof filter.status === "string" && filter.status !== "all") p.set("status", filter.status);
    const q = p.toString();
    router.push(`/statements${q ? `?${q}` : ""}`);
  }

  function add() {
    const ids = selected.map((l) => l.id);
    const categories = Object.fromEntries(selected.map((l) => [l.id, categoryOf(l)]));
    const to = dest;
    const toName = destinations.find((d) => d.id === to)?.name ?? "Personal";
    run(async () => {
      const res = await addLinesAction({ lineIds: ids, ctx: to, categories });
      if (res.ok && res.needsChoice.length > 0) {
        const items = res.needsChoice.flatMap((n) => {
          const line = byId.get(n.lineId);
          return line ? [{ line, how: n.how, existing: n.existing }] : [];
        });
        if (items.length > 0) setDups({ dest: to, destName: toName, items });
      }
      return res;
    });
  }

  /** Drops a row from the duplicates list once it is dealt with; closes it when empty. */
  function settled(lineId: number) {
    setDups((d) => {
      if (!d) return d;
      const items = d.items.filter((i) => i.line.id !== lineId);
      return items.length > 0 ? { ...d, items } : null;
    });
  }

  function addAnyway(item: DuplicateItem) {
    if (!dups) return;
    const id = item.line.id;
    const to = dups.dest;
    run(async () => {
      const res = await addLinesAction({ lineIds: [id], ctx: to, categories: { [id]: categoryOf(item.line) }, force: [id] });
      if (res.ok) {
        const again = res.needsChoice.find((n) => n.lineId === id);
        if (again) setDups((d) => (d ? { ...d, items: d.items.map((i) => (i.line.id === id ? { ...i, how: again.how, existing: again.existing } : i)) } : d));
        else settled(id);
      }
      return res;
    });
  }

  function takeBack(l: LedgerLine) {
    // Taking back an added row deletes its expense: ask first. A linked
    // row only loses its link, so it goes back at once.
    if (l.expense && !l.linked) setConfirmTake(l);
    else run(() => takeBackLineAction(l.id));
  }

  if (!hasStatements) {
    return (
      <div className="alert-info">
        No card statements yet. Import one to see every spend here.{" "}
        <Link href="/statements/import" className="font-semibold underline">
          Import statement
        </Link>
      </div>
    );
  }

  const allTicked = tickable.length > 0 && tickable.every((l) => ticked.has(l.id));
  const selectAll = (on: boolean) => setTicked(on ? new Set(tickable.map((l) => l.id)) : new Set());
  /** What a row needs, the same for the desktop table and the phone list. */
  const rowProps = (l: LedgerLine) => ({
    line: l,
    loanName: l.loanKey ? loanNames[l.loanKey] ?? null : null,
    gstReason: gstReasons[l.id] ?? null,
    statement: statementLabels[l.statementId] ?? null,
    ticked: ticked.has(l.id),
    onTick: (on: boolean) =>
      setTicked((t) => {
        const next = new Set(t);
        if (on) next.add(l.id);
        else next.delete(l.id);
        return next;
      }),
    open: open === l.id,
    onToggle: () => setOpen((o) => (o === l.id ? null : l.id)),
    category: categoryOf(l),
    categories,
    onCategory: (c: string) => setCats((m) => ({ ...m, [l.id]: c })),
    pending,
    onTakeBack: () => takeBack(l),
    onClearMark: () => run(() => clearNotMineAction(l.id)),
  });
  const groupValue = typeof filter.status === "object" ? filter.status.groupId : "";
  const strip: [string, number][] = [
    ["Charged", totals.charged],
    ["Personal", totals.personal],
    ["Groups", totals.groups],
    ["Not mine", totals.notMine],
    ["Not added", totals.notAdded],
  ];

  return (
    <div className={`space-y-4 ${selected.length > 0 ? "pb-40" : ""}`}>
      {review ? (
        <section className="card">
          <StatementVerdict review={review.review} label={review.label} />
        </section>
      ) : null}
      {alreadyNote ? (
        <div className="alert-info flex items-start justify-between gap-3">
          <span>
            {alreadyNote === 1
              ? "1 row was already on file and was updated, not added again."
              : `${alreadyNote} rows were already on file and were updated, not added again.`}
          </span>
          <button type="button" className="shrink-0" aria-label="Dismiss" onClick={() => setAlreadyNote(null)}>
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* Filters: cards, then year and month or the statement, then status, kind and search. */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Cards">
            <button type="button" aria-pressed={filter.cardId === null} className={chip(filter.cardId === null)} onClick={() => set({ cardId: null })}>
              All cards
            </button>
            {cards.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={filter.cardId === c.id}
                className={chip(filter.cardId === c.id)}
                onClick={() => set({ cardId: filter.cardId === c.id ? null : c.id })}
              >
                <CreditCardIcon className="h-4 w-4 text-muted" />
                {c.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            {statement !== null ? (
              <button type="button" className={chip(true)} onClick={() => go(null)} aria-label={`Statement: ${statementLabels[statement]}. Clear`}>
                Statement: {statementLabels[statement]}
                <XIcon className="h-3.5 w-3.5" />
              </button>
            ) : (
              <>
                <MonthPicker
                  align="end"
                  className="py-1.5"
                  label="Period"
                  months={pickable}
                  years={years}
                  value={filter.month ? `${year}-${filter.month}` : year}
                  yearChoice
                  disabled={pending}
                  onChange={pickPeriod}
                />
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
            {(
              [
                ["all", "All"],
                ["personal", "Personal"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter.status === id} className={chip(filter.status === id)} onClick={() => set({ status: id })}>
                {label}
              </button>
            ))}
            {groupsInData.length > 0 ? (
              <label>
                <span className="sr-only">Group</span>
                <select
                  className={`select w-auto rounded-full py-1.5 ${groupValue ? "border-primary/40 bg-primary/10" : ""}`}
                  value={groupValue}
                  onChange={(e) => set({ status: e.target.value ? { groupId: e.target.value } : "all" })}
                >
                  <option value="">Groups</option>
                  {groupsInData.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {(
              [
                ["notMine", "Not mine"],
                ["notAdded", "Not added"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter.status === id} className={chip(filter.status === id)} onClick={() => set({ status: id })}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:justify-end">
            <label>
              <span className="sr-only">Kind</span>
              <select className="select w-auto py-1.5" value={filter.kind} onChange={(e) => set({ kind: e.target.value as RowKind | "all" })}>
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="relative min-w-0 flex-1 sm:max-w-[14rem]">
              <span className="sr-only">Search</span>
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input type="search" className="input py-1.5 pl-9" placeholder="Search" value={filter.search} onChange={(e) => set({ search: e.target.value })} />
            </label>
          </div>
        </div>
      </div>

      {/* Totals for what the filters show. Credits are in none of them. */}
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5" data-totals>
        {strip.map(([label, value], i) => (
          <div key={label} className={`rounded-lg bg-ink/5 px-3 py-2 ${i === 0 ? "col-span-2 sm:col-span-1" : ""}`}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className={`tabular-nums ${i === 0 ? "text-base font-semibold" : "font-medium"}`}>{formatINR(value)}</dd>
          </div>
        ))}
      </dl>

      {/* The column filter, removable here even when it hides every row. */}
      <ActiveFilters
        filters={[categoryFilter ? { label: `Category: ${categoryFilter}`, onClear: () => setCategoryFilter(null) } : null]}
        onClearAll={() => setCategoryFilter(null)}
      />
      {lines.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">{statement !== null ? "This statement has no rows on file." : `No card spends in ${year}.`}</p>
      ) : filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">No rows match these filters.</p>
      ) : (
        <div className="space-y-4">
          {/* Desktop: the same table as the group expense lists. Both layouts
              are in the page and CSS picks one. */}
          <div className="hidden overflow-hidden rounded-xl border border-ink/10 md:block">
            <table className="list-table table-fixed">
              <thead>
                <tr>
                  <th scope="col" className="w-12 px-3 py-3">
                    <SelectAllCheckbox
                      selected={tickable.filter((l) => ticked.has(l.id)).length}
                      total={tickable.length}
                      onChange={selectAll}
                      label="Select all rows not added"
                    />
                  </th>
                  <SortHeader label="Date" sortKey="date" sort={sort} onSort={onSort} className="w-32" />
                  <SortHeader label="Item" sortKey="item" sort={sort} onSort={onSort} />
                  <FilterHeader
                    label="Category"
                    allLabel="All categories"
                    options={categoryOptions}
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    sort={{ sortKey: "category" as SpendSort, sort, onSort }}
                    className="w-48"
                  />
                  <Th className="w-32">Card</Th>
                  <Th className="w-36">Status</Th>
                  <SortHeader label="Amount" sortKey="amount" sort={sort} onSort={onSort} align="right" className="w-32" />
                  <Th align="center" className="w-20">
                    Details
                  </Th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((l) => (
                  <SpendTableRow key={l.id} {...rowProps(l)} card={cardLabel.get(l.cardId) ?? ""} />
                ))}
              </tbody>
            </table>
          </div>

          {/* Phones: compact rows. */}
          <div className="space-y-2 md:hidden">
            <label className="flex w-fit items-center gap-2 px-3 text-sm text-muted">
              <input
                type="checkbox"
                className="h-4 w-4"
                disabled={tickable.length === 0}
                checked={allTicked}
                onChange={(e) => selectAll(e.target.checked)}
              />
              Select all{tickable.length > 0 ? ` ${tickable.length} not added` : ""}
            </label>
            <ul className="card divide-y divide-ink/[0.06] p-0">
              {sorted.map((l) => (
                <SpendRow key={l.id} {...rowProps(l)} />
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Stays above the phone's tab bar, so it is always in reach. */}
      {selected.length > 0 || error ? (
        <div className="fixed inset-x-4 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 space-y-2 md:bottom-6 md:left-auto md:right-8 md:w-[min(42rem,calc(100vw-20rem))]">
          {error ? (
            <div className="alert-error flex items-start justify-between gap-3 shadow-lg" role="alert">
              <span>{error}</span>
              <button type="button" className="shrink-0" aria-label="Dismiss" onClick={() => setError(null)}>
                <XIcon className="h-4 w-4" />
              </button>
            </div>
          ) : null}
          {selected.length > 0 ? (
            <SpendsBar
              count={selected.length}
              sum={selectedSum}
              dest={dest}
              destinations={destinations}
              pending={pending}
              onDest={setDest}
              onAdd={add}
              onNewCategory={() => setAsking("category")}
              onMarkNotMine={() => {
                setError(null);
                setAsking("notMine");
              }}
            />
          ) : null}
        </div>
      ) : null}

      {asking === "notMine" ? (
        <NotMineDialog
          count={selected.length}
          suggestions={notMineNames}
          pending={pending}
          error={error}
          onClose={() => setAsking(null)}
          onSave={(name) => {
            const ids = selected.map((l) => l.id);
            run(() => markNotMineAction(ids, name), () => setAsking(null));
          }}
        />
      ) : null}

      {asking === "category" ? (
        <NewCategoryDialog
          categories={categories}
          count={selected.length}
          onClose={() => setAsking(null)}
          onApply={(c) => {
            setCats((m) => ({ ...m, ...Object.fromEntries(selected.map((l) => [l.id, c])) }));
            setAsking(null);
          }}
        />
      ) : null}

      {dups ? (
        <DuplicatesDialog
          items={dups.items}
          destination={dups.destName}
          pending={pending}
          error={error}
          onClose={() => setDups(null)}
          onLink={(item) => run(() => linkLineAction(item.line.id, item.existing.id), () => settled(item.line.id))}
          onAddAnyway={addAnyway}
        />
      ) : null}

      {confirmTake ? (
        <Modal alert width="24rem" labelledBy="take-back-title" describedBy="take-back-text" onClose={() => setConfirmTake(null)}>
          <div className="modal-pop card w-full space-y-4">
            {confirmTake.expense?.group ? (
              <>
                <h2 id="take-back-title" className="section-title">
                  Take back this row?
                </h2>
                <p id="take-back-text" className="text-sm text-muted">
                  This deletes the expense from <span className="font-medium text-ink">{confirmTake.expense.group.name}</span>. The group&rsquo;s
                  balances change and its members are notified. The row goes back to Not added.
                </p>
              </>
            ) : (
              <>
                <h2 id="take-back-title" className="section-title">
                  Take this row back?
                </h2>
                <p id="take-back-text" className="text-sm text-muted">
                  The expense is deleted from Personal.
                </p>
              </>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" data-autofocus onClick={() => setConfirmTake(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => {
                  const id = confirmTake.id;
                  setConfirmTake(null);
                  run(() => takeBackLineAction(id));
                }}
              >
                Take back
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
