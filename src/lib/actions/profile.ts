"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { updateName } from "@/lib/users";
import { getIncomeHistory, getIncomeItems } from "@/lib/income";
import { type IncomeEntry, type IncomeItem } from "@/lib/incomeMath";
import { cleanText } from "@/lib/validate";

/**
 * The signed-in user's monthly income and its changes, for the eye button
 * on the profile page. The page itself never carries the amounts, so they
 * are not in its HTML until the user asks to see them.
 */
export async function revealIncomeAction(): Promise<
  | { ok: true; history: IncomeEntry[]; items: IncomeItem[] }
  | { ok: false; error: string }
> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };
  const [history, items] = await Promise.all([getIncomeHistory(email), getIncomeItems(email)]);
  return { ok: true, history, items };
}

export async function saveProfileAction(
  firstName: string,
  lastName: string,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return { ok: false, error: "Not signed in." };

  const first = cleanText(firstName, 40);
  if (!first) return { ok: false, error: "Please enter a first name." };

  await updateName(email, first, cleanText(lastName, 40) || null);
  revalidatePath("/", "layout");
  return { ok: true, message: "Profile updated successfully!" };
}
