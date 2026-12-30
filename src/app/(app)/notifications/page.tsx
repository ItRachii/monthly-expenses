import { requireUser } from "@/lib/session";
import { getNotifications } from "@/lib/notifications";
import { PageHeader } from "@/components/PageHeader";
import { NotificationList } from "./NotificationList";

// Activity for the signed-in user only; always fresh.
export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const user = await requireUser();
  const notifications = await getNotifications(user.email);

  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" />
      <div className="page-grid">
        <div className="page-main">
          <NotificationList notifications={notifications} renderedAt={Date.now()} />
        </div>
      </div>
    </div>
  );
}
