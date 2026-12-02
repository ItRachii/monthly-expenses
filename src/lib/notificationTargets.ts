// What a notification points at, and where opening it goes. Pure: no
// database or framework imports, so the push tests can check it directly.

/** A deleted expense as it was, since there is no row left to show. */
export interface DeletedExpense {
  date: string;
  item: string;
  category: string;
  amount: number;
  /** The receipt it belonged to, so its crossed-out row can sit under that receipt. */
  receiptId?: string;
}

/**
 * What a notification points at, so opening it lands on the record:
 * - expenses: the ids added or edited (one, or a receipt's or import's rows);
 * - deleted: what went, as a snapshot of each (one expense), or only a
 *   count and total when many went at once (a removed card or statement
 *   leaves no item names behind);
 * - settlement: the recorded payment (older ones also stored the month
 *   it was for, which is no longer read: balances are all-time);
 * - card: a card statement whose bill is due (no group).
 */
export type NotificationTarget =
  | { kind: "expenses"; ids: number[] }
  | { kind: "deleted"; items: DeletedExpense[]; count: number; total: number }
  | { kind: "settlement"; id: number }
  | { kind: "card"; cardId: string; statementId: number };

const isInt = (n: unknown): n is number => Number.isInteger(n);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const isYmd = (v: unknown): v is string => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Reads a stored target back, or null when it is missing or malformed. */
export function parseTarget(raw: unknown): NotificationTarget | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  if (t.kind === "expenses" && Array.isArray(t.ids) && t.ids.length > 0 && t.ids.every(isInt)) {
    return { kind: "expenses", ids: t.ids };
  }
  if (t.kind === "deleted" && Array.isArray(t.items) && isInt(t.count) && isNum(t.total)) {
    const items = t.items.filter(
      (i): i is DeletedExpense =>
        !!i && typeof i === "object" && isYmd((i as DeletedExpense).date) && isStr((i as DeletedExpense).item) && isStr((i as DeletedExpense).category) && isNum((i as DeletedExpense).amount),
    );
    return {
      kind: "deleted",
      items: items.map((i) => ({ date: i.date, item: i.item, category: i.category, amount: i.amount, ...(isStr(i.receiptId) ? { receiptId: i.receiptId } : {}) })),
      count: t.count,
      total: t.total,
    };
  }
  if (t.kind === "settlement" && isInt(t.id)) {
    return { kind: "settlement", id: t.id };
  }
  if (t.kind === "card" && isStr(t.cardId) && t.cardId.length > 0 && t.cardId.length <= 64 && isInt(t.statementId)) {
    return { kind: "card", cardId: t.cardId, statementId: t.statementId };
  }
  return null;
}

/**
 * Where opening a notification goes: the group, on the tab that holds its
 * record, with the notification's id so the page can find and highlight
 * that record. Older notifications with no target just open the group. A
 * card reminder opens the card review; one with neither stays on the list.
 */
export function notificationHref(n: { id: number; groupId: string | null; target: NotificationTarget | null }): string {
  if (n.target?.kind === "card") return `/statements?tab=overview&card=${encodeURIComponent(n.target.cardId)}&n=${n.id}`;
  if (!n.groupId) return "/notifications";
  const base = `/g/${encodeURIComponent(n.groupId)}`;
  if (!n.target) return base;
  const tab = n.target.kind === "settlement" ? "balances" : "expenses";
  return `${base}?tab=${tab}&n=${n.id}`;
}
