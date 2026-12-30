import { requireUser } from "@/lib/session";
import { doSignOut } from "@/lib/actions/auth";
import { PageHeader } from "@/components/PageHeader";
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
import { InfoTip } from "@/components/InfoTip";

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
    <div className="space-y-6">
      <PageHeader title="Profile" />
      <div className="page-grid">
        <div className="page-main space-y-6">
          <ProfileForm
            email={ownEmail(user.appUser) ?? "Sign in again to show your email"}
            firstName={user.appUser.firstName}
            lastName={user.appUser.lastName}
            image={user.image}
          />

          <IncomeSection hasRegular={hasRegular} canReveal={canReveal} currentMonth={currentMonth} />
        </div>

        {/* Settings: beside what you came to edit, below it on phones. */}
        <div className="page-aside space-y-6">
          <section className="card space-y-4">
            <div className="flex items-center gap-1">
              <h2 className="section-title">Appearance</h2>
              <InfoTip label="appearance">Saved on this device. System follows your phone or computer.</InfoTip>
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
      </div>
    </div>
  );
}
