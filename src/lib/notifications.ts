import { Prisma } from "@prisma/client";
import { after } from "next/server";
import { prisma, type Db } from "./prisma";
import { getGroupMembers } from "./groups";
import { pushToUsers } from "./push";

export type NotificationType =
  | "expense_added"
  | "expense_updated"
  | "expense_deleted"
  | "settlement_recorded"
  | "group_renamed"
  | "member_added"
  | "member_joined"
  | "card_due";

import { notificationHref, parseTarget, type NotificationTarget } from "./notificationTargets";
export { notificationHref, parseTarget, type DeletedExpense, type NotificationTarget } from "./notificationTargets";

// Deliberately excludes actor_email: the client renders only the message
// (which uses display names), so the actor's address never leaves the server.
export interface NotificationDTO {
  id: number;
  /** Null for a notification about no group (a card reminder). */
  groupId: string | null;
  /** The group's current name, so each item says where it happened; "Card statements" with no group. */
  groupName: string;
  type: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  /** Where opening it goes. */
  href: string;
}

/**
 * Creates one notification per relevant group member, excluding the actor (you
 * don't get notified about your own action). Best-effort: a failure here must
 * never break the underlying expense/settlement write, so callers wrap it.
 */
export async function notifyGroup(params: {
  groupId: string;
  actorEmail: string;
  type: NotificationType;
  message: string;
  /** The record it is about, so opening it lands there. */
  target?: NotificationTarget;
}): Promise<void> {
  const members = await getGroupMembers(params.groupId);
  const recipients = members
    .map((m) => m.email)
    .filter((email) => email !== params.actorEmail);
  if (recipients.length === 0) return;

  const created = await prisma.notification.createManyAndReturn({
    data: recipients.map((recipientEmail) => ({
      recipientEmail,
      groupId: params.groupId,
      actorEmail: params.actorEmail,
      type: params.type,
      message: params.message,
      target: params.target ? (params.target as unknown as Prisma.InputJsonObject) : Prisma.DbNull,
    })),
    select: { id: true, recipientEmail: true },
  });

  // The same notification on their devices, opening where the in-app one
  // does. Sent after the response, so a slow push service never holds up
  // the save.
  const target = params.target ?? null;
  after(() => pushToUsers({
    groupId: params.groupId,
    message: params.message,
    recipients: created.map((n) => ({
      userId: n.recipientEmail,
      url: notificationHref({ id: n.id, groupId: params.groupId, target }),
    })),
  }));
}

/** Where a notification with no group says it happened. */
const CARD_TITLE = "Card statements";

/**
 * One notification for the owner alone, with no group and no actor: a card
 * due-date reminder. Written with `db`, so a caller can make it part of its
 * own transaction; it returns the push to send once that commits. The push
 * is best-effort, like a group's.
 */
export async function notifyOwner(
  params: {
    recipient: string;
    type: "card_due";
    message: string;
    target: NotificationTarget;
    /** Pushes with the same tag replace each other on a device. */
    tag: string;
  },
  db: Db = prisma,
): Promise<() => void> {
  const n = await db.notification.create({
    data: {
      recipientEmail: params.recipient,
      groupId: null,
      actorEmail: null,
      type: params.type,
      message: params.message,
      target: params.target as unknown as Prisma.InputJsonObject,
    },
    select: { id: true },
  });
  return () =>
    after(() =>
      pushToUsers({
        groupId: null,
        title: CARD_TITLE,
        tag: params.tag,
        message: params.message,
        recipients: [{ userId: params.recipient, url: notificationHref({ id: n.id, groupId: null, target: params.target }) }],
      }),
    );
}

/** Unread notifications only: once seen, an item leaves the tab for good. */
export async function getNotifications(
  email: string,
  limit = 50,
): Promise<NotificationDTO[]> {
  const rows = await prisma.notification.findMany({
    where: { recipientEmail: email, isRead: false },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { group: { select: { name: true } } },
  });
  return rows.map((n) => ({
    id: n.id,
    groupId: n.groupId,
    groupName: n.group?.name ?? CARD_TITLE,
    type: n.type,
    message: n.message,
    isRead: n.isRead,
    createdAt: n.createdAt.toISOString(),
    href: notificationHref({ id: n.id, groupId: n.groupId, target: parseTarget(n.target) }),
  }));
}

/**
 * The record one of the user's notifications points at, when it belongs
 * to them and to this group; opening it also marks it read. Null for
 * someone else's notification, another group's, or one with no target.
 */
export async function openNotification(email: string, id: number, groupId: string): Promise<NotificationFocus | null> {
  const n = await prisma.notification.findFirst({ where: { id, recipientEmail: email, groupId }, select: { type: true, target: true, isRead: true } });
  if (!n) return null;
  if (!n.isRead) await prisma.notification.updateMany({ where: { id, recipientEmail: email }, data: { isRead: true } });
  const target = parseTarget(n.target);
  return target ? { id, type: n.type, target } : null;
}

/** An opened notification, as the group page needs it to land on its record. */
export interface NotificationFocus {
  /** The notification's id, so the same one is only applied once. */
  id: number;
  type: string;
  target: NotificationTarget;
}

export async function getUnreadCount(email: string): Promise<number> {
  return prisma.notification.count({
    where: { recipientEmail: email, isRead: false },
  });
}

export async function markAllRead(email: string): Promise<void> {
  await prisma.notification.updateMany({
    where: { recipientEmail: email, isRead: false },
    data: { isRead: true },
  });
}

export async function markRead(email: string, id: number): Promise<void> {
  await prisma.notification.updateMany({
    where: { id, recipientEmail: email },
    data: { isRead: true },
  });
}
