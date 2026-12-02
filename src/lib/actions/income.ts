"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import {
  addIncomeItem,
  deleteIncomeItem,
  getIncomeHistory,
  setExtraIncomeAsked,
  setIncomePrompt,
  setMonthlyIncome,
  updateIncomeItem,
  type IncomeItemInput,
} from "@/lib/income";
import { INCOME_KINDS, incomeMonthOptions, previousMonth, type IncomeKind } from "@/lib/incomeMath";
import { updateName } from "@/lib/users";
import { monthKey } from "@/lib/format";
import { cleanText, isValidMonth, parseMoney } from "@/lib/validate";

type Result = { ok: boolean; error?: string };

const INCOME_ERROR = "Enter your monthly income as an amount like 50000 or 50000.50.";

/** Validates "apply from" for an income change: this month or earlier. */
function checkFromMonth(fromMonth: unknown): string | { error: string } {
  const current = monthKey(new Date());
  if (fromMonth === undefined || fromMonth === null || fromMonth === "") return current;
  if (typeof fromMonth !== "string" || !isValidMonth(fromMonth))
    return { error: "Pick the month the income applies from." };
  if (fromMonth > current) return { error: "Income can't start in a future month." };
  return fromMonth;
}

/**
 * Saves the monthly income from the popup or the Personal page. A first
 * income needs no month (it also covers earlier months); a change applies
 * from `fromMonth`.
 */
export async function saveIncomeAction(amount: string, fromMonth?: string): Promise<Result> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  const income = parseMoney(amount);
  if (income === null) return { ok: false, error: INCOME_ERROR };
  const from = checkFromMonth(fromMonth);
  if (typeof from !== "string") return { ok: false, error: from.error };
  const first = (await getIncomeHistory(email)).length === 0;
  await setMonthlyIncome(email, income, from);
  // As in onboarding: a first income doesn't bring the monthly question
  // straight after the popup.
  if (first) await setExtraIncomeAsked(email, previousMonth(monthKey(new Date())));
  revalidatePath("/", "layout");
  return { ok: true };
}

/** "Remind me later" (popup returns on next sign-in) or "Skip" (never pops up again). */
export async function dismissIncomePromptAction(choice: "later" | "skipped"): Promise<Result> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  if (choice !== "later" && choice !== "skipped") return { ok: false, error: "Unknown choice." };
  await setIncomePrompt(email, choice);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** New-user onboarding: confirm the name and set the (required) income. */
export async function completeOnboardingAction(
  firstName: string,
  lastName: string,
  amount: string,
): Promise<Result> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  const first = cleanText(typeof firstName === "string" ? firstName : "", 40);
  if (!first) return { ok: false, error: "Please enter a first name." };
  const income = parseMoney(amount);
  if (income === null) return { ok: false, error: INCOME_ERROR };
  await updateName(email, first, cleanText(typeof lastName === "string" ? lastName : "", 40) || null);
  if ((await getIncomeHistory(email)).length === 0) {
    await setMonthlyIncome(email, income);
    await setExtraIncomeAsked(email, previousMonth(monthKey(new Date())));
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

type IncomeItemFields = { month: string; kind: string; amount: string; note?: string };

const NOT_FOUND = "That entry no longer exists.";

/** Shared check for adding and editing a dated income entry. */
function checkIncomeItem(input: IncomeItemFields): IncomeItemInput | { error: string } {
  const month = input?.month;
  if (typeof month !== "string" || !isValidMonth(month) || !incomeMonthOptions(monthKey(new Date())).includes(month))
    return { error: "Pick this month or an earlier one." };
  const kind = input.kind;
  if (typeof kind !== "string" || !(INCOME_KINDS as readonly string[]).includes(kind))
    return { error: "Pick a type of income." };
  const amount = parseMoney(input.amount);
  if (amount === null || (amount <= 0 && kind !== "regular"))
    return { error: "Enter an amount like 5000 or 5000.50." };
  const note = cleanText(typeof input.note === "string" ? input.note : "", 60) || null;
  return { month, kind: kind as IncomeKind, amount, note };
}

export async function addIncomeItemAction(input: IncomeItemFields): Promise<Result> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  const checked = checkIncomeItem(input);
  if ("error" in checked) return { ok: false, error: checked.error };
  await addIncomeItem(email, checked);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateIncomeItemAction(id: number, input: IncomeItemFields): Promise<Result> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  if (!Number.isInteger(id)) return { ok: false, error: NOT_FOUND };
  const checked = checkIncomeItem(input);
  if ("error" in checked) return { ok: false, error: checked.error };
  if (!(await updateIncomeItem(email, id, checked))) return { ok: false, error: NOT_FOUND };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteIncomeItemAction(id: number): Promise<Result> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  if (!Number.isInteger(id)) return { ok: false, error: NOT_FOUND };
  if (!(await deleteIncomeItem(email, id))) return { ok: false, error: NOT_FOUND };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** "No other income" answer for the month just ended. */
export async function answerExtraIncomeAction(month: string): Promise<Result> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  if (month !== previousMonth(monthKey(new Date()))) return { ok: false, error: "Pick a month to answer for." };
  await setExtraIncomeAsked(email, month);
  revalidatePath("/", "layout");
  return { ok: true };
}
