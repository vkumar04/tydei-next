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
import {
  cogRowPriceDiscrepancyReason,
  type SavingsSuppressedReason,
} from "@/lib/cog/savings"

export async function getCOGRecords(input: COGFilters) {
  const { facility } = await requireFacility()
  const filters = cogFiltersSchema.parse(input)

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

  const recordsWithFlag = records.map((r) => ({
    ...r,
    _onContract: (r.vendor?.contracts.length ?? 0) > 0,
  }))

  return serialize({ records: recordsWithFlag, total })
}

export async function createCOGRecord(input: CreateCOGRecordInput) {
  const session = await requireFacility()
  await requireCanMutate()
  const data = createCOGRecordSchema.parse(input)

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

export async function getVendorCOGSpend(vendorId: string): Promise<number> {
  const { facility } = await requireFacility()
  const result = await prisma.cOGRecord.aggregate({
    where: { facilityId: facility.id, vendorId },
    _sum: { extendedPrice: true },
  })
  return Number(result._sum.extendedPrice ?? 0)
}

export async function computePricingVsCOG(
  vendorId: string,
  pricingItems: { vendorItemNo: string; unitPrice: number }[]
): Promise<number> {
  const { facility } = await requireFacility()

  if (pricingItems.length === 0) return 0

  const cogRecords = await prisma.cOGRecord.findMany({
    where: {
      facilityId: facility.id,
      vendorId,
      vendorItemNo: { in: pricingItems.map((p) => p.vendorItemNo).filter(Boolean) },
    },
    select: { vendorItemNo: true, quantity: true },
  })

  const cogQtyMap = new Map<string, number>()
  for (const r of cogRecords) {
    if (!r.vendorItemNo) continue
    cogQtyMap.set(r.vendorItemNo, (cogQtyMap.get(r.vendorItemNo) ?? 0) + r.quantity)
  }

  let total = 0
  let matchedItems = 0
  for (const item of pricingItems) {
    const historicalQty = cogQtyMap.get(item.vendorItemNo)
    if (historicalQty && historicalQty > 0) {
      total += historicalQty * item.unitPrice
      matchedItems++
    }
  }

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

export async function deleteCOGRecord(id: string) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const deleted = await prisma.cOGRecord.delete({ where: { id, facilityId: facility.id } })
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, [deleted.vendorId])
  await invalidateFacilityAnalytics(facility.id)
  return { recomputeFailures: accrualRecomputeWarnings(accrualReport) }
}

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

export async function getCOGImportHistory(_facilityId?: string) {
  const { facility } = await requireFacility()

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

export async function getCOGStats() {
  const { facility } = await requireFacility()

  const [
    totalItems,
    totalSpendResult,
    onContractCount,
    vendorGroups,
    dateRange,
    suppressedGroups,
  ] = await Promise.all([
    prisma.cOGRecord.count({
      where: { facilityId: facility.id },
    }),
    prisma.cOGRecord.aggregate({
      where: { facilityId: facility.id },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.count({
      where: {
        facilityId: facility.id,
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
    }),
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
    prisma.cOGRecord.groupBy({
      by: ["savingsSuppressedReason", "uomMismatch"],
      where: {
        facilityId: facility.id,
        savingsAmount: null,
        OR: [{ savingsSuppressedReason: { not: null } }, { uomMismatch: true }],
      },
      _count: { id: true },
    }),
  ])

  const priceDiscrepancyByReason: Record<SavingsSuppressedReason, number> = {
    uom_mismatch: 0,
    exceeds_spend: 0,
  }
  for (const g of suppressedGroups) {
    const reason = cogRowPriceDiscrepancyReason({ ...g, savingsAmount: null })
    if (reason) priceDiscrepancyByReason[reason] += g._count.id
  }
  const priceDiscrepancyCount =
    priceDiscrepancyByReason.uom_mismatch + priceDiscrepancyByReason.exceeds_spend

  const totalSpend = Number(totalSpendResult._sum.extendedPrice ?? 0)
  const offContractCount = totalItems - onContractCount

  const mappedVendorIds = Array.from(
    new Set(
      vendorGroups
        .map((g) => g.vendorId)
        .filter((v): v is string => !!v),
    ),
  )
  // auth-scope-scanner-skip: Vendor is a global (non-tenant) table; this is a display-name lookup for vendorIds already scoped to this facility's COG rows above.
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

  return serialize({
    totalItems,
    totalSpend,
    onContractCount,
    offContractCount,
    priceDiscrepancyCount,
    priceDiscrepancyByReason,
    uniqueVendors,
    topVendors,
    minPODate: dateRange._min.transactionDate ?? null,
    maxPODate: dateRange._max.transactionDate ?? null,
  })
}
