"use server"

/**
 * Batched renewal-risk lookup for the vendor portal. The single-
 * contract `getRenewalRisk` is fine for the contract-detail view
 * but renewals lists need risk-per-row across many contracts; this
 * helper does it in one pass.
 *
 * Vendor-only: gates via `requireVendor` and bounds the query to
 * the caller's `vendorId`. No cross-tenant leak risk because every
 * read is filtered by `vendorId = vendor.id`.
 */

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { contractsOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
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
    // 2026-06-09 audit M9 (group-vendor drift class): grouped contracts
    // list the caller in `additionalVendorIds`, not `vendorId` — the
    // bare vendorId filter made every grouped row throw the "not
    // accessible" rejection below for a vendor who legitimately
    // participates in the contract.
    where: {
      AND: [{ id: { in: contractIds } }, contractsOwnedByVendor(vendor.id, divisionIds)],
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

  // Reject explicitly when any caller-supplied id isn't owned by this
  // vendor. Silent omission means a UI that loops the original
  // contractIds array would hit `undefined` for unauthorized rows;
  // failing loud catches client mistakes (and surface-level probing)
  // early. Security audit Info finding 2026-04-26 — silent-drop
  // hardening.
  const ownedIds = new Set(contracts.map((c) => c.id))
  const unowned = contractIds.filter((id) => !ownedIds.has(id))
  if (unowned.length > 0) {
    throw new Error(
      `Renewal-risk batch rejected — ${unowned.length} contract id(s) not accessible.`,
    )
  }

  // Per-contract open-issue + price-variance pulls. Batched to avoid
  // N round-trips across the 20-row renewals page.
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
          // Aggregated over EVERY matching line, not a sample of 500.
          //
          // This was `findMany({ take: 500 })` with NO orderBy, reduced into a
          // per-facility AVERAGE variance % — a rate over a capped denominator
          // whose membership Postgres was free to choose differently on each
          // call, so the same facility could score differently run to run.
          //
          // InvoiceLineItem reaches facilityId through the `invoice` relation and
          // Prisma cannot group by a relation field, so group by invoiceId and
          // fold up. `_count` makes the fold a WEIGHTED mean — averaging the
          // per-invoice averages unweighted would over-count small invoices.
          // `_avg` is null when a group has no non-null values (verified against
          // prisma.io/docs 2026-07-28), hence the ?? 0.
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
