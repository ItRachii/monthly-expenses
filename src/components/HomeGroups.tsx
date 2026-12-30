"use client";

import Link from "next/link";
import { useState } from "react";
import type { GroupBalance } from "@/lib/balances";
import { BalanceHeadline, BalanceLines } from "./BalanceSummary";

// Splitwise-style group cards: net balance headline + per-member lines.
// Settled-up groups collapse behind a toggle so the list stays scannable.

function GroupCard({ g }: { g: GroupBalance }) {
  return (
    <Link
      href={`/g/${encodeURIComponent(g.id)}`}
      className="card col-span-full block min-w-0 transition hover:border-ink/20 hover:bg-ink/5 md:col-span-4"
    >
      <div className="truncate subsection-title">{g.name}</div>
      <div className="mt-2">
        <BalanceHeadline net={g.settled ? 0 : g.net} />
      </div>
      {g.lines.length > 0 ? (
        <div className="mt-3">
          <BalanceLines lines={g.lines} />
        </div>
      ) : null}
    </Link>
  );
}

export function HomeGroups({ groups }: { groups: GroupBalance[] }) {
  const [showSettled, setShowSettled] = useState(false);
  const active = groups.filter((g) => !g.settled);
  const settled = groups.filter((g) => g.settled);

  return (
    <section className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="section-title">Groups</h2>
        <Link href="/groups" className="link text-sm">
          All groups
        </Link>
      </div>
      <div className="page-grid empty:hidden">
        {active.map((g) => (
          <GroupCard key={g.id} g={g} />
        ))}
        {showSettled ? settled.map((g) => <GroupCard key={g.id} g={g} />) : null}
      </div>
      {settled.length > 0 ? (
        <button
          type="button"
          className="btn-secondary w-full"
          onClick={() => setShowSettled((v) => !v)}
        >
          {showSettled
            ? "Hide settled-up groups"
            : `Show ${settled.length} settled-up group${settled.length === 1 ? "" : "s"}`}
        </button>
      ) : null}
      {groups.length === 0 ? (
        <div className="alert-info">
          You&apos;re not in any groups yet.{" "}
          <Link href="/groups" className="link">
            Create one
          </Link>{" "}
          to split expenses with others.
        </div>
      ) : null}
    </section>
  );
}
