"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "@/components/Tabs";

export type StatementTab = "spends" | "emis" | "cards";

/**
 * The three tabs of /statements. Switching only rewrites `tab` in the
 * address, so the other filters stay and nothing reloads.
 */
export function StatementTabs({
  initial,
  spends,
  emis,
  cards,
}: {
  initial: StatementTab;
  spends: ReactNode;
  emis: ReactNode;
  cards: ReactNode;
}) {
  const [tab, setTab] = useState<StatementTab>(initial);

  function pick(next: StatementTab) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "spends") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end border-b border-ink/10">
        <Tabs<StatementTab>
          label="Card statements"
          value={tab}
          onChange={pick}
          tabs={[
            { id: "spends", label: "Spends" },
            { id: "emis", label: "EMIs" },
            { id: "cards", label: "Cards & statements", shortLabel: "Cards" },
          ]}
        />
      </div>
      <div role="tabpanel" aria-label={tab === "spends" ? "Spends" : tab === "emis" ? "EMIs" : "Cards & statements"}>
        {tab === "spends" ? spends : tab === "emis" ? emis : cards}
      </div>
    </div>
  );
}
