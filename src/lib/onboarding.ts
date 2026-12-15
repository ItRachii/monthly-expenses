// The onboarding survey's questions and the check on its answers. Shared by
// the welcome page (client) and its server action, so it must stay free of
// server-only and client-only imports.

import { CATEGORIES } from "./constants";

export const GOALS = [
  { id: "personal", label: "My own spending", hint: "Day-to-day expenses and savings" },
  { id: "groups", label: "Shared expenses", hint: "Split bills and settle up" },
  { id: "emis", label: "EMIs and loans", hint: "Monthly instalments and fees" },
] as const;

export const SHARING = [
  { id: "flatmates", label: "Flatmates" },
  { id: "partner", label: "Partner" },
  { id: "family", label: "Family" },
  { id: "trips", label: "Friends and trips" },
  { id: "none", label: "No one" },
] as const;

/** The categories offered: all but the catch-all "Other". */
export const SURVEY_CATEGORIES = CATEGORIES.filter((c) => c !== "Other");

export type Goal = (typeof GOALS)[number]["id"];
export type Sharing = (typeof SHARING)[number]["id"];

/** What is stored in app_users.onboarding_survey. */
export interface SurveyAnswers {
  goals: Goal[];
  sharing: Sharing[];
  categories: string[];
  /** The whole survey was skipped. */
  skipped: boolean;
  /** When it was finished or skipped (ISO). */
  at: string;
}

/** Keeps only known ids, once each, in the order offered. */
function pick<T extends string>(raw: unknown, allowed: readonly T[]): T[] {
  const given = new Set(Array.isArray(raw) ? raw : []);
  return allowed.filter((a) => given.has(a));
}

/**
 * Cleans answers from the client: unknown values are dropped, never
 * rejected, since every question is optional. "No one" wins over any other
 * sharing answer it was picked with.
 */
export function cleanSurvey(raw: unknown, skipped: boolean, now: Date): SurveyAnswers {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const sharing = pick(r.sharing, SHARING.map((s) => s.id));
  return {
    goals: skipped ? [] : pick(r.goals, GOALS.map((g) => g.id)),
    sharing: skipped ? [] : sharing.includes("none") ? ["none"] : sharing,
    categories: skipped ? [] : pick(r.categories, SURVEY_CATEGORIES),
    skipped,
    at: now.toISOString(),
  };
}
