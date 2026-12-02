"use server"

import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { spendConcentration } from "@/lib/contracts/performance-metrics"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"

export async function getVendorCustomerConcentration(input?: {
  trailingDays?: number
}) {
  return withTelemetry(
    "getVendorCustomerConcentration",
    { trailingDays: input?.trailingDays ?? 365 },
    () => _getVendorCustomerConcentrationImpl(input),
  )
}

async function _getVendorCustomerConcentrationImpl(input?: {
  trailingDays?: number
}) {
  const { vendor } = await requireVendor()
  const days = input?.trailingDays ?? 365

  const today = new Date()
  const since = new Date(today)
  since.setDate(since.getDate() - days)

  const rows = await prisma.cOGRecord.groupBy({
    by: ["facilityId"],
    where: {
      vendorId: vendor.id,
      transactionDate: { gte: since, lte: today },
    },
    _sum: { extendedPrice: true },
  })

  const byId = new Map<string, number>()
  for (const r of rows) {
    if (!r.facilityId) continue
    byId.set(r.facilityId, Number(r._sum.extendedPrice ?? 0))
  }

  const facilities = await prisma.facility.findMany({
    where: { id: { in: Array.from(byId.keys()) } },
    select: { id: true, name: true },
  })
  const nameById = new Map(facilities.map((f) => [f.id, f.name]))

  const facilitySpends = Array.from(byId.entries()).map(([id, spend]) => ({
    vendorId: nameById.get(id) ?? id,
    spend,
  }))

  const result = spendConcentration(facilitySpends)
  return serialize({
    ...result,
    facilityCount: facilitySpends.length,
    trailingDays: days,
  })
}
