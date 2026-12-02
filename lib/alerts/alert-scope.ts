import { Prisma } from "@/lib/generated/prisma/client"
import { excludeSpendTargetAlerts } from "./spend-target-filter"
import { excludeVendorProposalAlerts } from "./vendor-proposal-filter"

export const OPEN_ALERT_STATUSES = ["new_alert", "read"] as const

export interface AlertScope {
  portalType: "facility" | "vendor"
  facilityId?: string
  vendorId?: string
}

export function excludeNonInboxAlerts(): Prisma.AlertWhereInput[] {
  return [excludeSpendTargetAlerts(), excludeVendorProposalAlerts()]
}

function tenantClause(scope: AlertScope): Prisma.AlertWhereInput {
  return scope.portalType === "vendor"
    ? { vendorId: scope.vendorId }
    : { facilityId: scope.facilityId }
}

export function openAlertWhere(scope: AlertScope): Prisma.AlertWhereInput {
  return {
    ...tenantClause(scope),
    portalType: scope.portalType,
    status: { in: [...OPEN_ALERT_STATUSES] },
    AND: excludeNonInboxAlerts(),
  }
}

export function inboxAlertScope(scope: AlertScope): Prisma.AlertWhereInput[] {
  return [
    tenantClause(scope),
    { portalType: scope.portalType },
    ...excludeNonInboxAlerts(),
  ]
}
