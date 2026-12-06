import { z } from "zod"
import type { Prisma } from "@/lib/generated/prisma/client"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

export const AUDIT_LOG_DEFAULT_PAGE_SIZE = 50
export const AUDIT_LOG_MAX_PAGE_SIZE = 100
export const AUDIT_FACILITY_FILTER_HINT =
  "Matches only entries that record a facility id, or changes to the facility itself. Most contract, invoice, PO and case changes do not record one, so they are not included."

const optionalText = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((v) => (v ? v : undefined))

const optionalDay = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => v === undefined || /^\d{4}-\d{2}-\d{2}$/.test(v), {
    message: "Dates must be YYYY-MM-DD",
  })
  .refine((v) => v === undefined || !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), {
    message: "Dates must be valid calendar dates",
  })

export const adminAuditLogQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(100).nullish(),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .optional()
    .transform((n) => Math.min(n ?? AUDIT_LOG_DEFAULT_PAGE_SIZE, AUDIT_LOG_MAX_PAGE_SIZE)),
  action: optionalText,
  entityType: optionalText,
  actor: optionalText,
  facilityId: optionalText,
  from: optionalDay,
  to: optionalDay,
})

export type AdminAuditLogQueryInput = z.input<typeof adminAuditLogQuerySchema>
export type AdminAuditLogQuery = z.output<typeof adminAuditLogQuerySchema>

export function normalizeAuditEntityType(entityType: string): string {
  return entityType
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_")
    .toLowerCase()
}

function camelAuditEntityType(snake: string): string {
  return snake.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

export function auditEntityTypeVariants(entityType: string): string[] {
  const snake = normalizeAuditEntityType(entityType)
  return [...new Set([entityType, snake, camelAuditEntityType(snake)])]
}

export function auditEntityTypeFacets(stored: readonly string[]): string[] {
  return [...new Set(stored.map(normalizeAuditEntityType))]
    .filter((t) => t.length > 0)
    .sort((a, b) => a.localeCompare(b))
}

function nextDay(day: string): Date {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d
}

export function auditLogWhere(q: AdminAuditLogQuery): Prisma.AuditLogWhereInput {
  const and: Prisma.AuditLogWhereInput[] = []
  if (q.action) and.push({ action: insensitiveContains(q.action) })
  if (q.entityType) and.push({ entityType: { in: auditEntityTypeVariants(q.entityType) } })
  if (q.actor) {
    and.push({
      user: {
        OR: [{ email: insensitiveContains(q.actor) }, { name: insensitiveContains(q.actor) }],
      },
    })
  }
  if (q.facilityId) {
    and.push({
      OR: [
        { metadata: { path: ["facilityId"], equals: q.facilityId } },
        { entityType: "facility", entityId: q.facilityId },
      ],
    })
  }
  if (q.from || q.to) {
    and.push({
      createdAt: {
        ...(q.from && { gte: new Date(`${q.from}T00:00:00Z`) }),
        ...(q.to && { lt: nextDay(q.to) }),
      },
    })
  }
  return and.length === 0 ? {} : { AND: and }
}

export interface AuditMetadataSections {
  before: unknown
  after: unknown
  rest: Record<string, unknown> | null
}

export function auditMetadataSections(metadata: unknown): AuditMetadataSections {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return { before: undefined, after: undefined, rest: metadata === null || metadata === undefined ? null : { value: metadata } }
  }
  const { before, after, ...rest } = metadata as Record<string, unknown>
  return {
    before,
    after,
    rest: Object.keys(rest).length > 0 ? rest : null,
  }
}
