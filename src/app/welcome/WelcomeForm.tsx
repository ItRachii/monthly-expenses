"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { completeOnboardingAction, type OnboardingInput } from "@/lib/actions/income";
import { isMoneyInput } from "@/components/IncomePrompt";
import { CheckIcon, CreditCardIcon, PeopleIcon, WalletIcon } from "@/components/Icons";
import { GOALS, SHARING, SURVEY_CATEGORIES, type Goal, type Sharing } from "@/lib/onboarding";
import { InfoTip } from "@/components/InfoTip";

const GOAL_ICONS: Record<Goal, typeof WalletIcon> = {
  personal: WalletIcon,
  groups: PeopleIcon,
  emis: CreditCardIcon,
};

// The same on/off look as the filter chips on the statements pages.
const on = "border-primary/40 bg-primary/10";

const STEPS = [
  { title: "Welcome to Ledger", sub: "A few quick questions so the app fits how you use money. Skip any of them." },
  { title: "Who do you share costs with?", sub: "Pick everyone that applies." },
  { title: "Where does most of your money go?", sub: "Pick your main categories." },
  { title: "Your monthly income", sub: "Your fixed take-home pay.", more: "Lets the app show what you save each month after your own spending and your share in groups." },
] as { title: string; sub: string; /** A longer reason, behind an info icon. */ more?: string }[];

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/**
 * New-user onboarding: a short survey, one question per step. Answers stay
 * in this component and are saved once, at the end; skipping the whole
 * survey also ends onboarding.
 */
export function WelcomeForm({ firstName, lastName }: { firstName: string; lastName: string }) {
  const [step, setStep] = useState(0);
  const [first, setFirst] = useState(firstName);
  const [last, setLast] = useState(lastName);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [sharing, setSharing] = useState<Sharing[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [income, setIncome] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const last_ = step === STEPS.length - 1;

  function finish(input: OnboardingInput | null) {
    startTransition(async () => {
      const res = await completeOnboardingAction(input);
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        // Errors are about the name or the income; show the step they are on.
        if (input && !input.firstName.trim()) setStep(0);
        return;
      }
      router.replace("/");
      router.refresh();
    });
  }

  /** Next step, or save. `skip` drops this step's answer. */
  function next(skip: boolean) {
    setError(null);
    if (step === 0 && !first.trim()) return setError("Please enter a first name.");
    if (skip) {
      if (step === 0) setGoals([]);
      if (step === 1) setSharing([]);
      if (step === 2) setCategories([]);
      if (step === 3) setIncome("");
    }
    if (!last_) return setStep(step + 1);
    finish({
      firstName: first,
      lastName: last,
      income: skip ? "" : income,
      answers: { goals, sharing, categories },
    });
  }

  function onSharing(id: Sharing) {
    // "No one" and the others exclude each other.
    setSharing((s) => (id === "none" ? (s.includes("none") ? [] : ["none"]) : toggle(s.filter((v) => v !== "none"), id)));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        next(false);
      }}
      className="card w-full max-w-md space-y-6"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-1.5" aria-label={`Step ${step + 1} of ${STEPS.length}`} role="img">
          {STEPS.map((_, i) => (
            <span
              key={i}
              className={`h-1.5 w-8 rounded-full transition-colors ${i <= step ? "bg-primary" : "bg-ink/10"}`}
            />
          ))}
        </div>
        <button
          type="button"
          className="text-sm font-medium text-muted transition hover:text-ink disabled:opacity-50"
          onClick={() => finish(null)}
          disabled={pending}
        >
          Skip survey
        </button>
      </div>

      <div>
        <h1>{STEPS[step].title}</h1>
        <div className="mt-1 flex items-center gap-1 text-sm text-muted">
          <p>{STEPS[step].sub}</p>
          {STEPS[step].more ? <InfoTip label="why we ask">{STEPS[step].more}</InfoTip> : null}
        </div>
      </div>

      {step === 0 ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="welcome-first">
                First name
              </label>
              <input
                id="welcome-first"
                className="input"
                value={first}
                onChange={(e) => {
                  setFirst(e.target.value);
                  setError(null);
                }}
                maxLength={40}
              />
            </div>
            <div>
              <label className="label" htmlFor="welcome-last">
                Last name
              </label>
              <input
                id="welcome-last"
                className="input"
                value={last}
                onChange={(e) => setLast(e.target.value)}
                maxLength={40}
              />
            </div>
          </div>
          <fieldset>
            <legend className="label">What do you want to track?</legend>
            <div className="mt-1 space-y-2">
              {GOALS.map((g) => {
                const Icon = GOAL_ICONS[g.id];
                const picked = goals.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={picked}
                    onClick={() => setGoals((s) => toggle(s, g.id))}
                    className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition hover:bg-ink/5 active:scale-[0.99] ${picked ? on : "border-ink/10"}`}
                  >
                    <Icon className={`h-5 w-5 shrink-0 ${picked ? "text-primary-light" : "text-muted"}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">{g.label}</span>
                      <span className="block text-xs text-muted">{g.hint}</span>
                    </span>
                    {picked ? <CheckIcon className="h-5 w-5 shrink-0 text-primary-light" /> : null}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </>
      ) : null}

      {step === 1 ? (
        <div className="flex flex-wrap gap-2">
          {SHARING.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={sharing.includes(s.id)}
              className={`chip-btn ${sharing.includes(s.id) ? on : ""}`}
              onClick={() => onSharing(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-wrap gap-2">
          {SURVEY_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={categories.includes(c)}
              className={`chip-btn ${categories.includes(c) ? on : ""}`}
              onClick={() => setCategories((s) => toggle(s, c))}
            >
              {c}
            </button>
          ))}
        </div>
      ) : null}

      {step === 3 ? (
        <div>
          <label className="label" htmlFor="welcome-income">
            Monthly income (₹)
          </label>
          <input
            id="welcome-income"
            className="input"
            type="text"
            inputMode="decimal"
            placeholder="e.g. 50000"
            value={income}
            onChange={(e) => {
              if (isMoneyInput(e.target.value)) setIncome(e.target.value);
              setError(null);
            }}
            autoFocus
          />
          <p className="mt-1 text-xs text-muted">
            You can change it later on your profile.
          </p>
        </div>
      ) : null}

      {error ? <div className="alert-error">{error}</div> : null}

      <div className="flex items-center gap-2">
        {step > 0 ? (
          <button type="button" className="btn-secondary" onClick={() => setStep(step - 1)} disabled={pending}>
            Back
          </button>
        ) : null}
        <button type="button" className="btn ml-auto text-muted hover:text-ink" onClick={() => next(true)} disabled={pending}>
          Skip
        </button>
        <button type="submit" className="btn-primary" disabled={pending}>
          {pending ? "Saving…" : last_ ? "Finish" : "Next"}
        </button>
      </div>
    </form>
  );
}
