import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"

export interface AlertCounts {
  byStatus: Record<string, number>
  bySeverity: Record<string, number>
  byType: Record<string, number>
  activeTotal: number
  unread: number
}

const ACTIVE_STATUSES = new Set(["new_alert", "read"])

export async function aggregateAlertCounts(
  baseScope: Prisma.AlertWhereInput[],
): Promise<AlertCounts> {
  const grouped = await prisma.alert.groupBy({
    by: ["status", "severity", "alertType"],
    where: { AND: baseScope },
    _count: { _all: true },
  })

  const counts: AlertCounts = {
    byStatus: {},
    bySeverity: {},
    byType: {},
    activeTotal: 0,
    unread: 0,
  }
  for (const g of grouped) {
    const n = g._count._all
    counts.byStatus[g.status] = (counts.byStatus[g.status] ?? 0) + n
    if (ACTIVE_STATUSES.has(g.status)) {
      counts.activeTotal += n
      counts.bySeverity[g.severity] = (counts.bySeverity[g.severity] ?? 0) + n
      counts.byType[g.alertType] = (counts.byType[g.alertType] ?? 0) + n
    }
    if (g.status === "new_alert") counts.unread += n
  }
  return counts
}
