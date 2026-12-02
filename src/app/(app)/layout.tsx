import { offlineOwnerFor, requireUser } from "@/lib/session";
import { getUnreadCount } from "@/lib/notifications";
import { displayNameFor } from "@/lib/users";
import { Sidebar } from "@/components/Sidebar";
import { SidebarProvider } from "@/components/SidebarContext";
import { AppMain } from "@/components/AppMain";
import { MobileTopBar } from "@/components/MobileTopBar";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { OfflineSync } from "@/components/OfflineSync";
import { AddExpenseProvider } from "@/components/AddExpense";
import { getSidebarGroups, getUserGroups } from "@/lib/groups";
import { statementsEnabled } from "@/lib/features";
import { redirect } from "next/navigation";
import { getIncomeHistory, getIncomeItems } from "@/lib/income";
import { extraIncomeQuestion, incomePromptFor } from "@/lib/incomeMath";
import { monthKey } from "@/lib/format";
import { IncomePromptHost } from "@/components/IncomePrompt";
import { ExtraIncomePromptHost } from "@/components/ExtraIncomePrompt";
import { AppBadge } from "@/components/AppBadge";
import { vapidPublicKey } from "@/lib/push";

// Every page in this group depends on the signed-in user, so never prerender.
export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();
  const displayName = displayNameFor(user.appUser, user.name || user.email);
  const [unreadCount, groups, incomeHistory, incomeItems, sidebarGroups] = await Promise.all([
    getUnreadCount(user.email),
    getUserGroups(user.email),
    getIncomeHistory(user.email),
    getIncomeItems(user.email),
    getSidebarGroups(user.email),
  ]);
  // New users set their income before anything else; existing users without
  // one get a skippable popup.
  const incomePrompt = user.appUser
    ? incomePromptFor(user.appUser, incomeHistory.length > 0, new Date())
    : "none";
  if (incomePrompt === "onboarding") redirect("/welcome");
  // Once a month, ask about extra income for the month just ended. Never
  // together with the income popup; the rule returns null in that case.
  const currentMonth = monthKey(new Date());
  const extraMonth = user.appUser
    ? extraIncomeQuestion(
        user.appUser.extraIncomeAsked,
        incomeHistory.length > 0 || incomeItems.length > 0,
        incomePrompt,
        currentMonth,
      )
    : null;
  const offlineOwner = offlineOwnerFor(user);
  const statements = statementsEnabled();
  const addContexts = [
    { value: "personal", label: "Personal" },
    ...groups.map((g) => ({ value: g.id, label: g.name })),
  ];

  return (
    <SidebarProvider>
      <AddExpenseProvider contexts={addContexts} offlineOwner={offlineOwner}>
        <div className="flex min-h-dvh flex-col md:flex-row">
          {/* Desktop: left sidebar. Mobile: a top bar (profile + notifications)
              and a bottom tab bar; these handle their own safe-area insets. */}
          <Sidebar name={displayName} image={user.image} unreadCount={unreadCount} statements={statements} groups={sidebarGroups} />
          <MobileTopBar image={user.image} unreadCount={unreadCount} />
          <AppMain>{children}</AppMain>
          <MobileBottomNav statements={statements} />
          {/* Replays expenses queued while offline. The tag is an opaque HMAC of
              the user's email, so queue items carry no PII and never sync into
              a different account on a shared device. */}
          <OfflineSync ownerTag={offlineOwner} />
          {/* The unread count on the installed app's home-screen icon, and this
              device's push subscription once notifications are allowed. */}
          <AppBadge unreadCount={unreadCount} vapidKey={vapidPublicKey()} />
          {incomePrompt === "popup" ? <IncomePromptHost /> : null}
          {extraMonth ? <ExtraIncomePromptHost month={extraMonth} currentMonth={currentMonth} /> : null}
        </div>
      </AddExpenseProvider>
    </SidebarProvider>
  );
}
