"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { invalidateFacilityAnalytics } from "@/lib/actions/analytics/_cache"
import { requireFacility } from "@/lib/actions/auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { optionalPrimaryContractVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { alertFiltersSchema, type AlertFilters } from "@/lib/validators/alerts"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { runAlertSynthesisForFacility } from "@/lib/alerts/synthesize-persist"
import { excludeSpendTargetAlerts } from "@/lib/alerts/spend-target-filter"
import { openAlertWhere, type AlertScope } from "@/lib/alerts/alert-scope"
import { aggregateAlertCounts } from "@/lib/alerts/alert-counts"
import {
  alertSearchWhere,
  alertStatusFilterWhere,
} from "@/lib/alerts/alert-list-filters"
import {
  planBulkAction,
  type BulkAlertAction,
} from "@/lib/alerts/bulk-actions"
import {
  buildTransitionPatch,
  type AlertStatusValue,
} from "@/lib/alerts/status-workflow"
import {
  rankAlerts,
  type AlertForRanking,
  type AlertSeverity,
  type AlertTypeValue,
  type RankedAlert,
} from "@/lib/alerts/priority-ranker"

export async function getAlerts(input: AlertFilters) {
  const { facility } = await requireFacility()
  const filters = alertFiltersSchema.parse(input)

  const baseScope: Prisma.AlertWhereInput[] = [
    { facilityId: facility.id },
    { portalType: filters.portalType },
    excludeSpendTargetAlerts(),
  ]

  const conditions: Prisma.AlertWhereInput[] = [...baseScope]

  if (filters.alertType) conditions.push({ alertType: filters.alertType })
  if (filters.severity) conditions.push({ severity: filters.severity })
  const statusWhere = filters.status
    ? { status: filters.status }
    : alertStatusFilterWhere(filters.statusFilter ?? "open")
  if (statusWhere) conditions.push(statusWhere)
  const searchWhere = alertSearchWhere(filters.search)
  if (searchWhere) conditions.push(searchWhere)

  const where: Prisma.AlertWhereInput = { AND: conditions }
  const page = filters.page ?? 1
  const pageSize = filters.pageSize ?? 20

  const [alerts, total, counts] = await Promise.all([
    prisma.alert.findMany({
      where,
      include: {
        contract: { select: { id: true, name: true, status: true } },
        vendor: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.alert.count({ where }),
    aggregateAlertCounts(baseScope),
  ])

  return serialize({ alerts, total, page, pageSize, counts })
}

export async function getAlert(id: string) {
  const { facility } = await requireFacility()

  const alert = await prisma.alert.findFirst({
    where: { id, facilityId: facility.id },
    include: {
      contract: {
        select: {
          id: true, name: true, status: true, contractNumber: true,
          effectiveDate: true, expirationDate: true, totalValue: true,
        },
      },
      vendor: { select: { id: true, name: true } },
      facility: { select: { id: true, name: true } },
    },
  })
  if (!alert) return null
  return serialize(alert)
}

export async function getOpenAlertCount(input: {
  facilityId?: string
  vendorId?: string
  portalType: "facility" | "vendor"
}) {
  const scope: AlertScope = { portalType: input.portalType }
  if (input.portalType === "facility") {
    const { facility } = await requireFacility()
    scope.facilityId = facility.id
    return prisma.alert.count({ where: openAlertWhere(scope) })
  }
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  scope.vendorId = vendor.id
  return prisma.alert.count({
    where: { AND: [openAlertWhere(scope), optionalPrimaryContractVisibleWhere(vendor.id, divisionIds)] },
  })
}

export async function markAlertRead(id: string) {
  // read-only-guard-skip: marking an alert "read" is cosmetic and does not change the open count.
  const { facility } = await requireFacility()
  await prisma.alert.update({
    where: { id, facilityId: facility.id },
    data: { status: "read", readAt: new Date() },
  })
}

export async function resolveAlert(id: string) {
  const session = await requireFacility()
  await requireCanMutate()
  await prisma.alert.update({
    where: { id, facilityId: session.facility.id },
    data: { status: "resolved", resolvedAt: new Date() },
  })
  await logAudit({
    userId: session.user.id,
    action: "alert.resolved",
    entityType: "alert",
    entityId: id,
  })
  await invalidateFacilityAnalytics(session.facility.id)
}

export async function dismissAlert(id: string) {
  const session = await requireFacility()
  await requireCanMutate()
  await prisma.alert.update({
    where: { id, facilityId: session.facility.id },
    data: { status: "dismissed", dismissedAt: new Date() },
  })
  await logAudit({
    userId: session.user.id,
    action: "alert.dismissed",
    entityType: "alert",
    entityId: id,
  })
  await invalidateFacilityAnalytics(session.facility.id)
}

export async function bulkResolveAlerts(ids: string[]) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const result = await prisma.alert.updateMany({
    where: { id: { in: ids }, facilityId: facility.id },
    data: { status: "resolved", resolvedAt: new Date() },
  })
  await invalidateFacilityAnalytics(facility.id)
  return { resolved: result.count }
}

export async function bulkDismissAlerts(ids: string[]) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const result = await prisma.alert.updateMany({
    where: { id: { in: ids }, facilityId: facility.id },
    data: { status: "dismissed", dismissedAt: new Date() },
  })
  await invalidateFacilityAnalytics(facility.id)
  return { dismissed: result.count }
}

export async function synthesizeAndPersistAlerts(): Promise<{
  created: number
  updated: number
  resolved: number
}> {
  const session = await requireFacility()
  await requireCanMutate()
  const synthesized = await runAlertSynthesisForFacility(session.facility.id, {
    auditUserId: session.user.id,
  })
  await invalidateFacilityAnalytics(session.facility.id)
  return synthesized
}

export async function bulkUpdateAlerts(input: {
  alertIds: string[]
  action: BulkAlertAction
}): Promise<{
  updated: number
  skipped: number
}> {
  const session = await requireFacility()
  await requireCanMutate()
  const facilityId = session.facility.id

  if (input.alertIds.length === 0) {
    return { updated: 0, skipped: 0 }
  }

  const rows = await prisma.alert.findMany({
    where: {
      id: { in: input.alertIds },
      facilityId,
    },
    select: { id: true, status: true },
  })

  const plan = planBulkAction({
    action: input.action,
    alerts: rows.map((r) => ({
      id: r.id,
      status: r.status as AlertStatusValue,
    })),
  })

  if (plan.toUpdate.length > 0) {
    await prisma.$transaction(
      plan.toUpdate.map((item) =>
        prisma.alert.update({
          where: { id: item.alertId, facilityId },
          data: {
            status: item.patch.status,
            ...(item.patch.readAt !== undefined
              ? { readAt: item.patch.readAt }
              : {}),
            ...(item.patch.resolvedAt !== undefined
              ? { resolvedAt: item.patch.resolvedAt }
              : {}),
            ...(item.patch.dismissedAt !== undefined
              ? { dismissedAt: item.patch.dismissedAt }
              : {}),
          },
        }),
      ),
    )
  }

  await logAudit({
    userId: session.user.id,
    action: `alerts.bulk_${input.action}`,
    entityType: "alert",
    metadata: {
      updated: plan.toUpdate.length,
      skipped: plan.skipped.length + (input.alertIds.length - rows.length),
    },
  })

  await invalidateFacilityAnalytics(facilityId)
  return {
    updated: plan.toUpdate.length,
    skipped: plan.skipped.length + (input.alertIds.length - rows.length),
  }
}

const alertIdsSchema = z.array(z.string().min(1).max(64)).max(500)

export async function markAlertsUnread(ids: string[]): Promise<{ updated: number }> {
  const session = await requireFacility()
  await requireCanMutate()
  const alertIds = alertIdsSchema.parse(ids)
  if (alertIds.length === 0) return { updated: 0 }
  const patch = buildTransitionPatch("new_alert")
  const result = await prisma.alert.updateMany({
    where: {
      id: { in: alertIds },
      facilityId: session.facility.id,
      portalType: "facility",
      status: "read",
    },
    data: { status: patch.status, readAt: null },
  })
  await logAudit({
    userId: session.user.id,
    action: "alerts.mark_unread",
    entityType: "alert",
    metadata: { updated: result.count, requested: alertIds.length },
  })
  await invalidateFacilityAnalytics(session.facility.id)
  return { updated: result.count }
}

export async function markAllAlertsRead(): Promise<{ updated: number }> {
  // read-only-guard-skip: cosmetic read-state only; does not change the open count.
  const session = await requireFacility()
  const facilityId = session.facility.id

  const rows = await prisma.alert.findMany({
    where: {
      facilityId,
      status: "new_alert",
      ...excludeSpendTargetAlerts(),
    },
    select: { id: true, status: true },
  })

  if (rows.length === 0) return { updated: 0 }

  const patch = buildTransitionPatch("read")
  await prisma.$transaction(
    rows.map((r) =>
      prisma.alert.update({
        where: { id: r.id, facilityId },
        data: {
          status: patch.status,
          readAt: patch.readAt ?? null,
        },
      }),
    ),
  )

  await logAudit({
    userId: session.user.id,
    action: "alerts.mark_all_read",
    entityType: "alert",
    metadata: { updated: rows.length },
  })

  return { updated: rows.length }
}

const RANKABLE_ALERT_TYPES: ReadonlyArray<AlertTypeValue> = [
  "off_contract",
  "expiring_contract",
  "tier_threshold",
  "rebate_due",
  "payment_due",
  "other",
]

function normalizeAlertType(value: string): AlertTypeValue {
  return (RANKABLE_ALERT_TYPES as readonly string[]).includes(value)
    ? (value as AlertTypeValue)
    : "other"
}

function extractDollarImpact(
  alertType: string,
  metadata: Record<string, unknown>,
): number | null {
  const pick = (k: string): number | null => {
    const v = metadata[k]
    return typeof v === "number" && Number.isFinite(v) ? v : null
  }
  switch (alertType) {
    case "off_contract":
      return pick("total_amount")
    case "expiring_contract":
      return pick("annual_value")
    case "tier_threshold":
      return pick("amount_needed")
    case "rebate_due":
    case "payment_due":
      return pick("amount")
    default:
      return null
  }
}

export async function getRankedAlerts(options?: {
  limit?: number
  statusFilter?: AlertStatusValue
}): Promise<RankedAlert[]> {
  const { facility } = await requireFacility()
  const limit = options?.limit ?? 20

  const where: Prisma.AlertWhereInput = {
    facilityId: facility.id,
    portalType: "facility",
    ...excludeSpendTargetAlerts(),
  }
  if (options?.statusFilter) {
    where.status = options.statusFilter
  } else {
    where.status = { in: ["new_alert", "read"] }
  }

  const rows = await prisma.alert.findMany({
    where,
    select: {
      id: true,
      severity: true,
      alertType: true,
      metadata: true,
      createdAt: true,
    },
  })

  const forRanking: AlertForRanking[] = rows.map((r) => {
    const metadata = (r.metadata ?? {}) as Record<string, unknown>
    return {
      id: r.id,
      severity: r.severity as AlertSeverity,
      alertType: normalizeAlertType(r.alertType),
      dollarImpact: extractDollarImpact(r.alertType, metadata),
      createdAt: r.createdAt,
    }
  })

  const ranked = rankAlerts(forRanking)
  return ranked.slice(0, limit)
}

