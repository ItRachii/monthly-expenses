"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "@/components/Tabs";

export type StatementTab = "overview" | "spends" | "emis" | "cards";

const LABEL: Record<StatementTab, string> = { overview: "Overview", spends: "Spends", emis: "EMIs", cards: "Cards & statements" };

/**
 * The tabs of /statements. Switching only rewrites `tab` in the address,
 * so the other filters stay and nothing reloads. The default tab carries
 * no `tab` in the address.
 */
export function StatementTabs({
  initial,
  defaultTab,
  overview,
  spends,
  emis,
  cards,
}: {
  initial: StatementTab;
  defaultTab: StatementTab;
  overview: ReactNode;
  spends: ReactNode;
  emis: ReactNode;
  cards: ReactNode;
}) {
  const [tab, setTab] = useState<StatementTab>(initial);

  function pick(next: StatementTab) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === defaultTab) url.searchParams.delete("tab");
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
            { id: "overview", label: "Overview" },
            { id: "spends", label: "Spends" },
            { id: "emis", label: "EMIs" },
            { id: "cards", label: "Cards & statements", shortLabel: "Cards" },
          ]}
        />
      </div>
      <div role="tabpanel" aria-label={LABEL[tab]}>
        {tab === "overview" ? overview : tab === "spends" ? spends : tab === "emis" ? emis : cards}
      </div>
    </div>
  );
}
