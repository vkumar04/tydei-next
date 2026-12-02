import { prisma } from "@/lib/db"

export async function createInAppNotificationsInternal(input: {
  userIds: string[]
  type: string
  title: string
  body?: string | null
  payload?: unknown
  actionUrl?: string | null
}): Promise<{ created: number }> {
  try {
    if (input.userIds.length === 0) return { created: 0 }
    const result = await prisma.notification.createMany({
      data: input.userIds.map((userId) => ({
        userId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        payload:
          input.payload === undefined
            ? undefined
            : (input.payload as never),
        actionUrl: input.actionUrl ?? null,
      })),
    })
    return { created: result.count }
  } catch (err) {
    console.warn("[createInAppNotificationsInternal] failed", err)
    return { created: 0 }
  }
}
