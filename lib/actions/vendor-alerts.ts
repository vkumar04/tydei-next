"use server"

import { unstable_rethrow } from "next/navigation"
import { z } from "zod"
import { prisma } from "@/lib/db"
import { failAction, type ActionFailure } from "@/lib/action-result"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { optionalPrimaryContractVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import type { AlertFilters } from "@/lib/validators/alerts"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { vendorAlertDivisionWhere, vendorAlertScope } from "@/lib/alerts/vendor-alert-scope"
import { aggregateAlertCounts } from "@/lib/alerts/alert-counts"

export async function getVendorAlerts(input: Omit<AlertFilters, "facilityId" | "portalType"> & { vendorId?: string }) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const { alertType, severity, status, page = 1, pageSize = 20 } = input

  const baseScope = vendorAlertScope(vendor.id, divisionIds)
  const conditions: Prisma.AlertWhereInput[] = [...baseScope]

  if (alertType) conditions.push({ alertType })
  if (severity) conditions.push({ severity })
  if (status) {
    conditions.push({ status })
  } else {
    conditions.push({ status: { in: ["new_alert", "read"] } })
  }

  const where: Prisma.AlertWhereInput = { AND: conditions }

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

export async function resolveVendorAlert(id: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  await prisma.alert.update({
    where: { id, vendorId: vendor.id, AND: [optionalPrimaryContractVisibleWhere(vendor.id, divisionIds), vendorAlertDivisionWhere(divisionIds)] },
    data: { status: "resolved", resolvedAt: new Date() },
  })
}

export async function dismissVendorAlert(id: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  await prisma.alert.update({
    where: { id, vendorId: vendor.id, AND: [optionalPrimaryContractVisibleWhere(vendor.id, divisionIds), vendorAlertDivisionWhere(divisionIds)] },
    data: { status: "dismissed", dismissedAt: new Date() },
  })
}

export async function bulkResolveVendorAlerts(ids: string[]) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  const result = await prisma.alert.updateMany({
    where: { id: { in: ids }, vendorId: vendor.id, AND: [optionalPrimaryContractVisibleWhere(vendor.id, divisionIds), vendorAlertDivisionWhere(divisionIds)] },
    data: { status: "resolved", resolvedAt: new Date() },
  })
  return { resolved: result.count }
}

export async function bulkDismissVendorAlerts(ids: string[]) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  const result = await prisma.alert.updateMany({
    where: { id: { in: ids }, vendorId: vendor.id, AND: [optionalPrimaryContractVisibleWhere(vendor.id, divisionIds), vendorAlertDivisionWhere(divisionIds)] },
    data: { status: "dismissed", dismissedAt: new Date() },
  })
  return { dismissed: result.count }
}

export async function markVendorAlertRead(id: string) {
  // read-only-guard-skip: cosmetic read-state only; never un-resolves.
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await prisma.alert.updateMany({
    where: { id, vendorId: vendor.id, status: "new_alert", AND: [optionalPrimaryContractVisibleWhere(vendor.id, divisionIds), vendorAlertDivisionWhere(divisionIds)] },
    data: { status: "read", readAt: new Date() },
  })
}

export async function bulkMarkVendorAlertsRead(ids: string[]) {
  // read-only-guard-skip: cosmetic read-state only; only new_alert→read.
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const result = await prisma.alert.updateMany({
    where: { id: { in: ids }, vendorId: vendor.id, status: "new_alert", AND: [optionalPrimaryContractVisibleWhere(vendor.id, divisionIds), vendorAlertDivisionWhere(divisionIds)] },
    data: { status: "read", readAt: new Date() },
  })
  return { updated: result.count }
}

export async function markAllVendorAlertsRead(): Promise<{ updated: number }> {
  // read-only-guard-skip: cosmetic read-state only; flips all unread → read.
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const result = await prisma.alert.updateMany({
    where: {
      vendorId: vendor.id,
      AND: [...vendorAlertScope(vendor.id, divisionIds), { status: "new_alert" }],
    },
    data: { status: "read", readAt: new Date() },
  })
  return { updated: result.count }
}

const vendorAlertIdsSchema = z.array(z.string().min(1).max(64)).max(500)

export async function markVendorAlertsUnread(
  ids: string[],
): Promise<{ updated: number } | ActionFailure> {
  try {
    const { vendor, user, divisionIds } = await requireVendorDivisionScope()
    await requireCanMutate()
    const alertIds = vendorAlertIdsSchema.parse(ids)
    if (alertIds.length === 0) return { updated: 0 }
    const result = await prisma.alert.updateMany({
      where: {
        id: { in: alertIds },
        vendorId: vendor.id,
        AND: [...vendorAlertScope(vendor.id, divisionIds), { status: "read" }],
      },
      data: { status: "new_alert", readAt: null },
    })
    await logAudit({
      userId: user.id,
      action: "alerts.vendor_mark_unread",
      entityType: "alert",
      metadata: { vendorId: vendor.id, requested: alertIds.length, updated: result.count },
    })
    return { updated: result.count }
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[markVendorAlertsUnread]", err, "Could not mark the alerts unread.", {
      count: Array.isArray(ids) ? ids.length : 0,
    })
  }
}
