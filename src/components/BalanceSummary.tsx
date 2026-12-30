import type { BalanceLine } from "@/lib/balances";
import { SETTLE_EPS } from "@/lib/settlementMath";
import { formatINR } from "@/lib/format";

// One look for "where do I stand" everywhere: the home group cards and the
// group page hero render these same pieces, so the two screens never drift.

/** Headline: You owe / You are owed, then the amount as the figure to read first. */
export function BalanceHeadline({ net, size = "card" }: { net: number; /** "hero" is the page's one big number. */ size?: "card" | "hero" }) {
  const figure = size === "hero" ? "display" : "figure";
  if (Math.abs(net) <= SETTLE_EPS) {
    return <span className={size === "hero" ? "figure block text-muted" : "block text-sm font-medium text-muted"}>You are settled up</span>;
  }
  const owed = net > 0;
  return (
    <span className="block min-w-0">
      <span className="block text-sm text-muted">{owed ? "You are owed overall" : "You owe overall"}</span>
      <span className={`${figure} mt-1 block truncate ${owed ? "text-positive" : "text-negative"}`}>{formatINR(Math.abs(net))}</span>
    </span>
  );
}

/** Per-person lines under the group page's headline. Renders nothing when empty. */
export function BalanceLines({ lines }: { lines: BalanceLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="space-y-0.5 border-l-2 border-ink/10 pl-3">
      {lines.map((l) => (
        <p key={`${l.key}-${l.direction}`} className="text-sm text-muted">
          {l.direction === "owes_you" ? (
            <>
              {l.name} owes you{" "}
              <span className="text-positive">{formatINR(l.amount)}</span>
            </>
          ) : (
            <>
              You owe {l.name}{" "}
              <span className="text-negative">{formatINR(l.amount)}</span>
            </>
          )}
        </p>
      ))}
    </div>
  );
}
