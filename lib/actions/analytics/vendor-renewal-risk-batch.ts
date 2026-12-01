"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { renewalRisk } from "@/lib/contracts/performance-metrics"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"

export interface VendorRenewalRiskRow {
  contractId: string
  riskScore: number
  riskLevel: "low" | "medium" | "high"
}

export async function getVendorRenewalRiskBatch(
  contractIds: string[],
): Promise<Record<string, VendorRenewalRiskRow>> {
  return withTelemetry(
    "getVendorRenewalRiskBatch",
    { count: contractIds.length },
    () => _getVendorRenewalRiskBatchImpl(contractIds),
  )
}

async function _getVendorRenewalRiskBatchImpl(
  contractIds: string[],
): Promise<Record<string, VendorRenewalRiskRow>> {
  if (contractIds.length === 0) return {}
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.contract.findMany({
    where: {
      AND: [{ id: { in: contractIds } }, contractsPrimaryOwnedByVendor(vendor.id, divisionIds)],
    },
    select: {
      id: true,
      facilityId: true,
      expirationDate: true,
      complianceRate: true,
      annualValue: true,
      rebates: {
        select: { rebateEarned: true, payPeriodEnd: true },
      },
      terms: {
        select: {
          tiers: {
            select: { rebateValue: true },
            orderBy: { tierNumber: "desc" },
            take: 1,
          },
        },
      },
    },
  })

  const ownedIds = new Set(contracts.map((c) => c.id))
  const unowned = contractIds.filter((id) => !ownedIds.has(id))
  if (unowned.length > 0) {
    throw new Error(
      `Renewal-risk batch rejected — ${unowned.length} contract id(s) not accessible.`,
    )
  }

  const facilityIds = Array.from(
    new Set(
      contracts
        .map((c) => c.facilityId)
        .filter((v): v is string => Boolean(v)),
    ),
  )

  const [openIssuesByContract, varianceByFacility] = await Promise.all([
    prisma.alert.groupBy({
      by: ["contractId"],
      where: {
        contractId: { in: contracts.map((c) => c.id) },
        status: "new_alert",
      },
      _count: { _all: true },
    }),
    facilityIds.length === 0
      ? Promise.resolve(
          [] as Array<{
            facilityId: string
            avg: number
            count: number
          }>,
        )
      : (async () => {
          const byInvoice = await prisma.invoiceLineItem.groupBy({
            by: ["invoiceId"],
            where: {
              invoice: { facilityId: { in: facilityIds } },
              variancePercent: { not: null },
            },
            _avg: { variancePercent: true },
            _count: { _all: true },
          })
          if (byInvoice.length === 0) return []

          const invoices = await prisma.invoice.findMany({
            where: { id: { in: byInvoice.map((g) => g.invoiceId) } },
            select: { id: true, facilityId: true },
          })
          const facilityByInvoice = new Map(invoices.map((i) => [i.id, i.facilityId]))

          const map = new Map<string, { sum: number; n: number }>()
          for (const g of byInvoice) {
            const fid = facilityByInvoice.get(g.invoiceId)
            if (!fid) continue
            const n = g._count._all
            const cur = map.get(fid) ?? { sum: 0, n: 0 }
            cur.sum += Math.abs(Number(g._avg.variancePercent ?? 0)) * n
            cur.n += n
            map.set(fid, cur)
          }
          return Array.from(map.entries()).map(([facilityId, v]) => ({
            facilityId,
            avg: v.n > 0 ? v.sum / v.n : 0,
            count: v.n,
          }))
        })(),
  ])

  const openIssueByContract = new Map<string, number>()
  for (const row of openIssuesByContract) {
    if (row.contractId) {
      openIssueByContract.set(row.contractId, row._count._all)
    }
  }
  const varianceByFacilityMap = new Map(
    varianceByFacility.map((r) => [r.facilityId, r.avg]),
  )

  const today = new Date()
  const out: Record<string, VendorRenewalRiskRow> = {}
  for (const c of contracts) {
    const projectedAnnualSpend = Number(c.annualValue ?? 0)
    const topRebateRaw = c.terms[0]?.tiers[0]?.rebateValue
    const topRebatePct = topRebateRaw != null ? Number(topRebateRaw) : 0
    const maxPossibleRebate = projectedAnnualSpend * topRebatePct
    const earned = sumEarnedRebatesLifetime(c.rebates)
    const rebateUtilization =
      maxPossibleRebate > 0
        ? Math.min(100, (earned / maxPossibleRebate) * 100)
        : 50

    const expiry = new Date(c.expirationDate)
    const daysRemaining = Math.max(
      0,
      Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)),
    )

    const result = renewalRisk({
      daysRemaining,
      compliancePct: Number(c.complianceRate ?? 50),
      avgPriceVariancePct: c.facilityId
        ? varianceByFacilityMap.get(c.facilityId) ?? 0
        : 0,
      avgResponseTimeHours: 8,
      rebateUtilizationPct: rebateUtilization,
      openIssues: openIssueByContract.get(c.id) ?? 0,
    })

    out[c.id] = {
      contractId: c.id,
      riskScore: result.riskScore,
      riskLevel: result.riskLevel,
    }
  }

  return serialize(out)
}
