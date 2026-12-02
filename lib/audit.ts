import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"

interface AuditLogParams {
  userId: string
  action: string
  entityType: string
  entityId?: string
  metadata?: Prisma.InputJsonValue
  ipAddress?: string
}

export async function logAudit(params: AuditLogParams): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: params.userId,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        metadata: params.metadata ?? undefined,
        ipAddress: params.ipAddress ?? null,
      },
    })
  } catch (error) {
    console.error("[audit] Failed to write audit log:", error)
  }
}
