"use server"

import { prisma } from "@/lib/db"
import { requireAuth } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"

const NOTIFICATION_BELL_LIMIT = 50

export interface NotificationRow {
  id: string
  type: string
  title: string
  body: string | null
  payload: unknown
  actionUrl: string | null
  readAt: string | null
  createdAt: string
}

export async function getMyNotifications(): Promise<{
  rows: NotificationRow[]
  unreadCount: number
  total: number
  limit: number
}> {
  const userId = await currentUserIdOrThrow()
  const [rows, unreadCount, total] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: NOTIFICATION_BELL_LIMIT,
    }),
    prisma.notification.count({ where: { userId, readAt: null } }),
    prisma.notification.count({ where: { userId } }),
  ])
  return serialize({
    total,
    limit: NOTIFICATION_BELL_LIMIT,
    rows: rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      payload: r.payload,
      actionUrl: r.actionUrl,
      readAt: r.readAt ? r.readAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    })),
    unreadCount,
  })
}

export async function markNotificationRead(id: string): Promise<void> {
  // read-only-guard-skip: personal read-state on the caller's OWN notification (scoped by userId), not a tenant business mutation — read-only `user` tier must still be able to clear its bell (like self-profile, which is untiered).
  const userId = await currentUserIdOrThrow()
  await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  })
}

export async function markAllNotificationsRead(): Promise<{ updated: number }> {
  // read-only-guard-skip: personal read-state on the caller's OWN notifications (scoped by userId) — see markNotificationRead.
  const userId = await currentUserIdOrThrow()
  const result = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  })
  return { updated: result.count }
}

async function currentUserIdOrThrow(): Promise<string> {
  const session = await requireAuth()
  return session.user.id
}
