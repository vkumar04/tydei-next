"use server"

import { prisma } from "@/lib/db"
import { invalidateFacilityAnalytics } from "@/lib/actions/analytics/_cache"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import {
  cogFiltersSchema,
  createCOGRecordSchema,
  type COGFilters,
  type CreateCOGRecordInput,
} from "@/lib/validators/cog-records"
import { cogRecordWhere } from "@/lib/contracts/cog-record-filter"
import { serialize } from "@/lib/serialize"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { cogRecordsOrderBy } from "@/lib/cog/cog-records-order-by"

// ─── List COG Records ───────────────────────────────────────────

export async function getCOGRecords(input: COGFilters) {
  const { facility } = await requireFacility()
  const filters = cogFiltersSchema.parse(input)

  // Canonical filter — shared with the CSV endpoint (app/api/cog/export).
  // These two were hand-rolled copies and had drifted: the export never read
  // `search`, so a searched view exported the whole facility. Route every COG
  // read through this helper so they cannot disagree again.
  const where = cogRecordWhere(facility.id, filters)
  const page = filters.page ?? 1
  const pageSize = filters.pageSize ?? 20

  const orderBy = cogRecordsOrderBy(filters.sortBy, filters.sortOrder)

  const [records, total] = await Promise.all([
    prisma.cOGRecord.findMany({
      where,
      include: {
        vendor: {
          select: {
            id: true,
            name: true,
            // Every active/expiring contract the vendor has at this
            // facility. If there's at least one, the row is on-contract.
            // Capped at 1 so the payload stays small — we only need
            // existence.
            contracts: {
              where: {
                ...engineEligibleContractWhere(),
                OR: [
                  { facilityId: facility.id },
                  { contractFacilities: { some: { facilityId: facility.id } } },
                ],
              },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.cOGRecord.count({ where }),
  ])

  // Attach a computed _onContract flag per row so the table renderer
  // doesn't need its own join or fall back to "does category have a
  // non-empty string" (which was the previous bug: rows imported without
  // categories were labelled Off Contract even when the vendor had an
  // active contract at this facility).
  const recordsWithFlag = records.map((r) => ({
    ...r,
    _onContract: (r.vendor?.contracts.length ?? 0) > 0,
  }))

  return serialize({ records: recordsWithFlag, total })
}

// ─── Create Single COG Record ───────────────────────────────────

export async function createCOGRecord(input: CreateCOGRecordInput) {
  const session = await requireFacility()
  await requireCanMutate()
  const data = createCOGRecordSchema.parse(input)

  // Mirror the bulk-import category inference: when the input doesn't
  // supply a category but does supply a vendorItemNo, look up the
  // ProductBenchmark for a categorized fallback. Caller's explicit
  // category always wins.
  let resolvedCategory = data.category ?? null
  if (!resolvedCategory && data.vendorItemNo) {
    const benchmark = await prisma.productBenchmark.findFirst({
      where: { vendorItemNo: data.vendorItemNo },
      select: { category: true },
    })
    if (benchmark?.category) resolvedCategory = benchmark.category
  }

  const record = await prisma.cOGRecord.create({
    data: {
      facilityId: session.facility.id,
      vendorId: data.vendorId,
      vendorName: data.vendorName,
      inventoryNumber: data.inventoryNumber,
      inventoryDescription: data.inventoryDescription,
      vendorItemNo: data.vendorItemNo,
      manufacturerNo: data.manufacturerNo,
      poNumber: data.poNumber,
      unitCost: data.unitCost,
      extendedPrice: data.extendedPrice,
      quantity: data.quantity,
      transactionDate: new Date(data.transactionDate),
      category: resolvedCategory,
      notes: data.notes,
      createdBy: session.user.id,
    },
  })

  // ─── W2.A.1 H-G — post-insert recompute ─────────────────────────
  // Without this, the just-inserted row sits at matchStatus=pending
  // forever (schema default) even if the vendor has an active
  // contract with a matching vendorItemNo. Mirrors the pattern used by
  // cog-import.ts: dynamic import to keep "use server" module graph
  // clean, scoped to this row's vendor+facility. Skipped when vendorId
  // is absent (nothing to recompute against).
  if (record.vendorId) {
    const { recomputeMatchStatusesForVendor } = await import(
      "@/lib/cog/recompute"
    )
    try {
      await recomputeMatchStatusesForVendor(prisma, {
        vendorId: record.vendorId,
        facilityId: record.facilityId,
      })
    } catch (err) {
      console.warn(
        `[createCOGRecord] recompute failed for vendor ${record.vendorId}`,
        err,
      )
    }
  }

  const accrualReport = await recomputeAccrualsAfterCogChange(session.facility.id, [
    record.vendorId,
  ])
  await invalidateFacilityAnalytics(session.facility.id)
  return {
    ...serialize(record),
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}

// ─── Vendor COG Spend (aggregate) ──────────────────────────────

export async function getVendorCOGSpend(vendorId: string): Promise<number> {
  const { facility } = await requireFacility()
  const result = await prisma.cOGRecord.aggregate({
    where: { facilityId: facility.id, vendorId },
    _sum: { extendedPrice: true },
  })
  return Number(result._sum.extendedPrice ?? 0)
}

// ─── Compute Pricing vs COG (projected spend) ──────────────────

/**
 * Match pricing file items against historical COG records to compute
 * projected annual spend. For each pricing item, finds the COG record
 * with the same vendorItemNo and uses historical quantity × proposed price.
 */
export async function computePricingVsCOG(
  vendorId: string,
  pricingItems: { vendorItemNo: string; unitPrice: number }[]
): Promise<number> {
  const { facility } = await requireFacility()

  if (pricingItems.length === 0) return 0

  // Get all COG records for this vendor with quantities
  const cogRecords = await prisma.cOGRecord.findMany({
    where: {
      facilityId: facility.id,
      vendorId,
      vendorItemNo: { in: pricingItems.map((p) => p.vendorItemNo).filter(Boolean) },
    },
    select: { vendorItemNo: true, quantity: true },
  })

  // Sum quantities by vendorItemNo
  const cogQtyMap = new Map<string, number>()
  for (const r of cogRecords) {
    if (!r.vendorItemNo) continue
    cogQtyMap.set(r.vendorItemNo, (cogQtyMap.get(r.vendorItemNo) ?? 0) + r.quantity)
  }

  // For each pricing item, projected spend = historical qty × proposed price
  let total = 0
  let matchedItems = 0
  for (const item of pricingItems) {
    const historicalQty = cogQtyMap.get(item.vendorItemNo)
    if (historicalQty && historicalQty > 0) {
      total += historicalQty * item.unitPrice
      matchedItems++
    }
  }

  // If no COG matches found, fall back to vendor's total COG spend
  if (matchedItems === 0) {
    const result = await prisma.cOGRecord.aggregate({
      where: { facilityId: facility.id, vendorId },
      _sum: { extendedPrice: true },
    })
    return Number(result._sum.extendedPrice ?? 0)
  }

  return total
}

async function distinctCogVendorIds(where: Prisma.COGRecordWhereInput): Promise<string[]> {
  const rows = await prisma.cOGRecord.findMany({
    where: { ...where, vendorId: { not: null } },
    select: { vendorId: true },
    distinct: ["vendorId"],
  })
  return rows.flatMap((r) => (r.vendorId ? [r.vendorId] : []))
}

// ─── Delete COG Record ──────────────────────────────────────────

export async function deleteCOGRecord(id: string) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const deleted = await prisma.cOGRecord.delete({ where: { id, facilityId: facility.id } })
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, [deleted.vendorId])
  await invalidateFacilityAnalytics(facility.id)
  return { recomputeFailures: accrualRecomputeWarnings(accrualReport) }
}

// ─── Bulk Delete ────────────────────────────────────────────────

export async function bulkDeleteCOGRecords(ids: string[]) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const where = { id: { in: ids }, facilityId: facility.id }
  const vendorIds = await distinctCogVendorIds(where)
  const result = await prisma.cOGRecord.deleteMany({ where })
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, vendorIds)
  await invalidateFacilityAnalytics(facility.id)
  return {
    deleted: result.count,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}

// ─── Clear All COG Records for Facility ────────────────────────

export async function clearAllCOGRecords() {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const where = { facilityId: facility.id }
  const vendorIds = await distinctCogVendorIds(where)
  const result = await prisma.cOGRecord.deleteMany({ where })
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, vendorIds)
  await invalidateFacilityAnalytics(facility.id)
  return {
    deleted: result.count,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}

// ─── Delete COG File (all records from a given import date) ────

export async function deleteCOGFileByDate(dateStr: string) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const date = new Date(dateStr)
  const nextDay = new Date(date)
  nextDay.setDate(nextDay.getDate() + 1)

  const where = {
    facilityId: facility.id,
    createdAt: { gte: date, lt: nextDay },
  }
  const vendorIds = await distinctCogVendorIds(where)
  const result = await prisma.cOGRecord.deleteMany({ where })
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, vendorIds)
  await invalidateFacilityAnalytics(facility.id)
  return {
    deleted: result.count,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}

// ─── Update COG Record ─────────────────────────────────────────

export async function updateCOGRecord(
  id: string,
  data: {
    inventoryNumber?: string
    inventoryDescription?: string
    unitCost?: number
    quantity?: number
    vendorName?: string
    vendorItemNo?: string
    category?: string
    notes?: string | null
  }
) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const extendedPrice =
    data.unitCost !== undefined && data.quantity !== undefined
      ? data.unitCost * data.quantity
      : undefined

  const before = await prisma.cOGRecord.findUniqueOrThrow({
    where: { id, facilityId: facility.id },
    select: { vendorId: true },
  })
  const updated = await prisma.cOGRecord.update({
    where: { id, facilityId: facility.id },
    data: {
      ...data,
      ...(extendedPrice !== undefined ? { extendedPrice } : {}),
    },
  })
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, [
    before.vendorId,
    updated.vendorId,
  ])
  await invalidateFacilityAnalytics(facility.id)
  return {
    ...serialize(updated),
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}

// ─── Import History (aggregate by date) ─────────────────────────

export async function getCOGImportHistory(_facilityId?: string) {
  const { facility } = await requireFacility()

  // Group records by calendar date (truncate timestamp to date) so bulk
  // imports that share the same day collapse into a single history entry.
  const rows = await prisma.$queryRaw<
    { date: Date; record_count: bigint; total_spend: number | null }[]
  >`
    SELECT DATE("createdAt") AS date,
           COUNT(*)::bigint AS record_count,
           COALESCE(SUM("extendedPrice"), 0) AS total_spend
    FROM cog_record
    WHERE "facilityId" = ${facility.id}
    GROUP BY DATE("createdAt")
    ORDER BY date DESC
    LIMIT 50
  `

  return serialize(
    rows.map((r) => ({
      date: r.date instanceof Date ? r.date.toISOString() : String(r.date),
      recordCount: Number(r.record_count),
      totalSpend: Number(r.total_spend ?? 0),
    }))
  )
}

// ─── COG Stats (aggregated server-side) ─────────────────────────

/**
 * Aggregated stats for the COG Data page.
 *
 * Savings reporting (Charles W1.M — fix Apr 2026):
 *   - `totalSavings` is the real sum of `COGRecord.savingsAmount` across
 *     matched rows (on_contract + price_variance). It is NEVER a
 *     synthetic multiplier of total spend. When no rows are matched (or
 *     enrichment hasn't run), this returns 0.
 *   - `matchedCount` lets the client distinguish "truly $0 savings" from
 *     "nothing to compute against yet".
 *   - `potentialEstimate` = `totalSpend * 0.05` is an illustrative
 *     benchmark only, surfaced as a muted secondary line. It is never
 *     presented as the headline Total Savings figure.
 */
export async function getCOGStats() {
  const { facility } = await requireFacility()

  const [
    totalItems,
    totalSpendResult,
    onContractCount,
    matchedAggregate,
    vendorGroups,
    dateRange,
  ] = await Promise.all([
    prisma.cOGRecord.count({
      where: { facilityId: facility.id },
    }),
    prisma.cOGRecord.aggregate({
      where: { facilityId: facility.id },
      _sum: { extendedPrice: true },
    }),
    // Charles 2026-04-23 — canonical on-contract count: matchStatus
    // in (on_contract, price_variance). Previously this used a raw SQL
    // vendor-join which counted "the vendor has a contract" (broader).
    // That gave a different number than the Match Pricing toast
    // (`matchCOGToContracts.onContractAfter`), and it showed 0 whenever
    // matchStatus was still `pending` despite there being contracts in
    // the system. Honest KPI: did the enrichment pipeline actually
    // attach this row to a contract item? That's matchStatus.
    prisma.cOGRecord.count({
      where: {
        facilityId: facility.id,
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
    }),
    // Sum real savings across matched rows. A row is "matched" when the
    // enrichment pipeline has attached it to contract pricing — i.e.
    // matchStatus is on_contract or price_variance. Everything else has
    // null savingsAmount by construction (see lib/cog/enrichment.ts).
    prisma.cOGRecord.aggregate({
      where: {
        facilityId: facility.id,
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
      _sum: { savingsAmount: true },
      _count: { _all: true },
    }),
    // Vick 2026-06-07: group by vendorId (not raw vendorName) so two
    // casings of the same vendor — e.g. "Smith and nephew" vs "Smith and
    // Nephew" — that were remapped to ONE vendorId collapse into a single
    // bucket. Grouping by raw case-sensitive vendorName over-counted
    // uniqueVendors and split topVendors. Rows with a null vendorId (never
    // remapped) are bucketed case-insensitively by name in JS below.
    prisma.cOGRecord.groupBy({
      by: ["vendorId", "vendorName"],
      where: {
        facilityId: facility.id,
        vendorName: { not: null },
        NOT: { vendorName: "" },
      },
      _count: { id: true },
    }),
    prisma.cOGRecord.aggregate({
      where: { facilityId: facility.id },
      _min: { transactionDate: true },
      _max: { transactionDate: true },
    }),
  ])

  const totalSpend = Number(totalSpendResult._sum.extendedPrice ?? 0)
  const offContractCount = totalItems - onContractCount

  // Vick 2026-06-07: collapse vendorGroups into one bucket per real vendor.
  // Mapped rows (vendorId set) key on vendorId; their display name comes
  // from the Vendor row so a remap is reflected immediately. Unmapped rows
  // (null vendorId) key on a case-insensitive name so two casings merge
  // into one bucket showing the first-seen original casing.
  const mappedVendorIds = Array.from(
    new Set(
      vendorGroups
        .map((g) => g.vendorId)
        .filter((v): v is string => !!v),
    ),
  )
  // auth-scope-scanner-skip: Vendor is a global (non-tenant) table; this is
  // a display-name lookup for vendorIds already scoped to this facility's
  // COG rows above.
  const vendorRows = mappedVendorIds.length
    ? await prisma.vendor.findMany({
        where: { id: { in: mappedVendorIds } },
        select: { id: true, name: true, displayName: true },
      })
    : []
  const vendorNameById = new Map(
    vendorRows.map((v) => [v.id, v.displayName ?? v.name]),
  )

  const buckets = new Map<string, { name: string; count: number }>()
  for (const g of vendorGroups) {
    const count = g._count.id
    if (g.vendorId) {
      const existing = buckets.get(g.vendorId)
      buckets.set(g.vendorId, {
        name:
          existing?.name ??
          vendorNameById.get(g.vendorId) ??
          g.vendorName ??
          "Unknown",
        count: (existing?.count ?? 0) + count,
      })
    } else {
      const raw = g.vendorName ?? ""
      const key = `name:${raw.trim().toLowerCase()}`
      const existing = buckets.get(key)
      buckets.set(key, {
        // Keep the first-seen original casing as the display name.
        name: existing?.name ?? (raw.trim() || "Unknown"),
        count: (existing?.count ?? 0) + count,
      })
    }
  }
  const sortedVendors = Array.from(buckets.values()).sort(
    (a, b) => b.count - a.count,
  )
  const uniqueVendors = sortedVendors.length
  const topVendors = sortedVendors.slice(0, 5)

  const matchedCount = matchedAggregate._count._all
  const totalSavings =
    matchedCount > 0 ? Number(matchedAggregate._sum.savingsAmount ?? 0) : 0
  // Illustrative benchmark only — never the headline figure.
  const potentialEstimate = totalSpend * 0.05

  return serialize({
    totalItems,
    totalSpend,
    onContractCount,
    offContractCount,
    uniqueVendors,
    topVendors,
    minPODate: dateRange._min.transactionDate ?? null,
    maxPODate: dateRange._max.transactionDate ?? null,
    totalSavings,
    matchedCount,
    potentialEstimate,
  })
}
