"use server"

import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import {
  adminAuditLogQuerySchema,
  auditEntityTypeFacets,
  auditLogWhere,
  type AdminAuditLogQueryInput,
} from "@/lib/admin/audit-log-query"

export interface AdminAuditLogRow {
  id: string
  createdAt: string
  action: string
  entityType: string
  entityId: string | null
  actor: { id: string; name: string; email: string }
  metadata: unknown
}

export interface AdminAuditLogPage {
  rows: AdminAuditLogRow[]
  nextCursor: string | null
}

export interface AdminAuditLogFacets {
  entityTypes: string[]
}

const MAX_ENTITY_TYPES = 200

export async function adminListAuditLog(
  input: AdminAuditLogQueryInput,
): Promise<SafeResult<AdminAuditLogPage>> {
  return toSafeResult("adminListAuditLog", {}, async () => {
    await requireAdmin()
    const q = adminAuditLogQuerySchema.parse(input ?? {})
    const rows = await prisma.auditLog.findMany({
      where: auditLogWhere(q),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: q.pageSize + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
      select: {
        id: true,
        createdAt: true,
        action: true,
        entityType: true,
        entityId: true,
        metadata: true,
        user: { select: { id: true, name: true, email: true } },
      },
    })
    const page = rows.slice(0, q.pageSize)
    const nextCursor = rows.length > q.pageSize ? (page[page.length - 1]?.id ?? null) : null
    return serialize({
      rows: page.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        actor: r.user,
        metadata: r.metadata,
      })),
      nextCursor,
    })
  })
}

export async function adminGetAuditLogFacets(): Promise<AdminAuditLogFacets> {
  await requireAdmin()
  const groups = await prisma.auditLog.groupBy({
    by: ["entityType"],
    orderBy: { entityType: "asc" },
    take: MAX_ENTITY_TYPES,
  })
  return { entityTypes: auditEntityTypeFacets(groups.map((g) => g.entityType)) }
}
