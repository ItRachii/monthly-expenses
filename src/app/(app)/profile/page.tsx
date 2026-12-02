import { requireUser } from "@/lib/session";
import { doSignOut } from "@/lib/actions/auth";
import { ThemeSelect } from "@/components/ThemeSelect";
import { PushToggle } from "@/components/AppBadge";
import { vapidPublicKey } from "@/lib/push";
import { statementsEnabled } from "@/lib/features";
import { DueRemindersToggle } from "./DueRemindersToggle";
import { ProfileForm } from "./ProfileForm";
import { ownEmail } from "@/lib/users";
import { IncomeSection } from "./IncomeSection";
import { getIncomeHistory, getIncomeItems } from "@/lib/income";
import { monthKey } from "@/lib/format";

export default async function ProfilePage() {
  const user = await requireUser();

  if (!user.appUser) {
    return (
      <div className="alert-error">
        User profile not found. Please try signing in again.
      </div>
    );
  }

  const currentMonth = monthKey(new Date());
  // Only whether income exists: amounts stay on the server until the user
  // presses the eye button.
  const [history, items] = await Promise.all([getIncomeHistory(user.email), getIncomeItems(user.email)]);
  const hasRegular = history.length > 0;
  const canReveal = hasRegular || items.length > 0;

  return (
    <div className="space-y-4">
      <h1>Profile</h1>
      <ProfileForm
        email={ownEmail(user.appUser) ?? "Sign in again to show your email"}
        firstName={user.appUser.firstName}
        lastName={user.appUser.lastName}
        image={user.image}
      />

      <IncomeSection hasRegular={hasRegular} canReveal={canReveal} currentMonth={currentMonth} />

      <section className="card flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="section-title">Appearance</h2>
          <p className="text-sm text-muted">Saved on this device. System follows your phone or computer.</p>
        </div>
        <ThemeSelect />
      </section>

      <PushToggle vapidKey={vapidPublicKey()} />

      {statementsEnabled() ? <DueRemindersToggle initial={user.appUser.cardDueReminders} /> : null}

      <form action={doSignOut}>
        <button type="submit" className="btn-danger">
          Sign out
        </button>
      </form>
    </div>
  );
}
