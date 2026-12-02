"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { spendConcentration } from "@/lib/contracts/performance-metrics"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"

export async function getFacilitySpendConcentration(input?: {
  trailingDays?: number
}) {
  return withTelemetry(
    "getFacilitySpendConcentration",
    { trailingDays: input?.trailingDays ?? 365 },
    () => _getFacilitySpendConcentrationImpl(input),
  )
}

async function _getFacilitySpendConcentrationImpl(input?: {
  trailingDays?: number
}) {
  const { facility } = await requireFacility()
  const days = input?.trailingDays ?? 365

  const today = new Date()
  const since = new Date(today)
  since.setDate(since.getDate() - days)

  const rows = await prisma.cOGRecord.groupBy({
    by: ["vendorId"],
    where: {
      facilityId: facility.id,
      transactionDate: { gte: since, lte: today },
    },
    _sum: { extendedPrice: true },
  })

  const byId = new Map<string, number>()
  for (const r of rows) {
    if (!r.vendorId) continue
    byId.set(r.vendorId, Number(r._sum.extendedPrice ?? 0))
  }

  const vendors = await prisma.vendor.findMany({
    where: { id: { in: Array.from(byId.keys()) } },
    select: { id: true, name: true },
  })
  const nameById = new Map(vendors.map((v) => [v.id, v.name]))

  const vendorSpends = Array.from(byId.entries()).map(([id, spend]) => ({
    vendorId: nameById.get(id) ?? id,
    spend,
  }))

  const result = spendConcentration(vendorSpends)

  const total = Array.from(byId.values()).reduce((s, v) => s + v, 0)
  const topVendors = Array.from(byId.entries())
    .map(([id, spend]) => ({
      vendorName: nameById.get(id) ?? "Unknown vendor",
      spend,
      pct: total > 0 ? (spend / total) * 100 : 0,
    }))
    .sort((a, b) => b.spend - a.spend)
    .slice(0, 5)

  return serialize({ ...result, topVendors })
}
