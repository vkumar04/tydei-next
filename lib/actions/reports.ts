"use server"

import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { computeSyntheticContractPeriods } from "@/lib/contracts/synthetic-periods"
import { getContractCapitalSchedule } from "@/lib/actions/contracts/tie-in"
import { buildReportDataRows } from "@/lib/reports/report-data-core"
import { reportAsOf, withBucketedRebates } from "@/lib/reports/rebate-period-buckets"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { cogPriceVarianceBand } from "@/lib/contracts/cog-variance-band"
import { formatCsvNumber } from "@/lib/reports/csv-export"
import { reportContractWhere } from "@/lib/reports/report-contract-scope"
import {
  PRICE_DISCREPANCY_SUPPRESSED_WHERE,
  cogRowPriceDiscrepancyReason,
} from "@/lib/cog/savings"

export async function getContracts(_facilityId?: string) {
  const { facility } = await requireFacility()

  const contracts = await prisma.contract.findMany({
    where: {
      facilityId: facility.id,
      ...engineEligibleContractWhere(),
    },
    include: {
      vendor: { select: { id: true, name: true } },
    },
    orderBy: { name: "asc" },
  })

  return serialize(
    contracts.map((c) => ({
      id: c.id,
      name: c.name,
      contractType: c.contractType,
      status: c.status,
      vendorId: c.vendor.id,
      vendorName: c.vendor.name,
    }))
  )
}

export async function getReportData(input: {
  facilityId?: string
  reportType: "usage" | "service" | "tie_in" | "capital" | "grouped"
  dateFrom: string
  dateTo: string
}) {
  const { facility } = await requireFacility()
  const facilityId = facility.id
  const { reportType, dateFrom, dateTo } = input

  const contracts = await prisma.contract.findMany({
    where: reportContractWhere(facilityId, reportType),
    include: {
      vendor: { select: { id: true, name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        select: {
          evaluationPeriod: true,
          appliesTo: true,
          categories: true,
          tiers: { orderBy: { tierNumber: "asc" as const } },
        },
        orderBy: { createdAt: "asc" as const },
      },
      periods: {
        where: {
          periodStart: { gte: new Date(dateFrom) },
          periodEnd: { lte: new Date(dateTo) },
        },
        orderBy: { periodStart: "asc" },
      },
      rebates: {
        select: {
          payPeriodEnd: true,
          rebateEarned: true,
          collectionDate: true,
          rebateCollected: true,
        },
      },
    },
    orderBy: { name: "asc" },
  })

  const windowEnd = new Date(dateTo)
  const windowStart = new Date(dateFrom)

  const contractRows = await buildReportDataRows({
    contracts,
    windowStart,
    windowEnd,
    computeSynthetic: (c) =>
      computeSyntheticContractPeriods(c, facilityId, {
        start: windowStart,
        end: windowEnd,
      }),
    resolveCapital: async (c) => {
      const sched = await getContractCapitalSchedule(c.id)
      return {
        capitalCost: sched.capitalCost,
        paidToDate: sched.paidToDate,
        remainingBalance: sched.remainingBalance,
      }
    },
  })

  return serialize({
    facilityName: facility.name,
    contracts: contractRows,
    reportType,
    dateFrom,
    dateTo,
  })
}

export async function getContractPeriodData(input: {
  contractId: string
  dateFrom?: string
  dateTo?: string
}) {
  const { facility } = await requireFacility()
  const { contractId, dateFrom, dateTo } = input

  const owned = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  if (!owned) return serialize([])

  const where: Record<string, unknown> = { contractId }
  if (dateFrom) where.periodStart = { gte: new Date(dateFrom) }
  if (dateTo) where.periodEnd = { lte: new Date(dateTo) }

  const [periods, rebates] = await Promise.all([
    prisma.contractPeriod.findMany({
      where,
      orderBy: { periodStart: "asc" },
    }),
    prisma.rebate.findMany({
      where: { contractId: owned.id },
      select: {
        payPeriodEnd: true,
        rebateEarned: true,
        collectionDate: true,
        rebateCollected: true,
      },
    }),
  ])

  const rows = periods.map((p) => ({
    id: p.id,
    periodStart: p.periodStart.toISOString(),
    periodEnd: p.periodEnd.toISOString(),
    totalSpend: Number(p.totalSpend),
    totalVolume: p.totalVolume,
    paymentExpected: Number(p.paymentExpected),
    paymentActual: Number(p.paymentActual),
    tierAchieved: p.tierAchieved,
  }))

  return serialize(
    withBucketedRebates(
      rows,
      rebates,
      reportAsOf(dateTo ? new Date(dateTo) : null),
    ),
  )
}

export async function exportReportCSV(input: {
  facilityId?: string
  reportType: string
  dateFrom: string
  dateTo: string
}) {
  const report = await getReportData({
    reportType: input.reportType as "usage" | "service" | "tie_in" | "capital" | "grouped",
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
  })

  const headers = [
    "Contract", "Vendor", "Period Start", "Period End",
    "Spend", "Volume", "Rebate Earned", "Collected on Rebates Earned in Period",
    "Payment Expected", "Payment Actual", "Tier",
  ]

  const rows = report.contracts.flatMap((c) => {
    const sum = (pick: (p: (typeof c.periods)[number]) => number) =>
      c.periods.reduce((s, p) => s + pick(p), 0)
    const periodLines = c.periods.map((p) =>
      [
        c.name, c.vendor, p.periodStart.split("T")[0], p.periodEnd.split("T")[0],
        p.totalSpend, p.totalVolume, p.rebateEarned, p.rebateCollected,
        p.paymentExpected, p.paymentActual, p.tierAchieved ?? "",
      ].map(csvCell).join(",")
    )
    const totalLine = [
      c.name, c.vendor, "Total (selected range)", "",
      sum((p) => p.totalSpend), sum((p) => p.totalVolume),
      sum((p) => p.rebateEarned), sum((p) => p.rebateCollected),
      sum((p) => p.paymentExpected), sum((p) => p.paymentActual), "",
    ].map(csvCell).join(",")
    return [...periodLines, totalLine]
  })

  return [headers.join(","), ...rows].join("\n")
}

function csvCell(value: string | number): string {
  const text = typeof value === "number" ? formatCsvNumber(value) : value
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const PRICE_DISCREPANCY_ROW_CAP = 1500
const PRICE_DISCREPANCY_HELD_ROW_CAP = 500

const priceDiscrepancyWhere = (facilityId: string) =>
  ({
    facilityId,
    matchStatus: { in: ["price_variance", "off_contract_item"] },
  }) satisfies Prisma.COGRecordWhereInput

export async function getPriceDiscrepancySummary(_facilityId?: string) {
  const { facility } = await requireFacility()
  const where = priceDiscrepancyWhere(facility.id)

  const [totalDiscrepancies, heldForReview, overcharge, undercharge] = await Promise.all([
    prisma.cOGRecord.count({ where }),
    prisma.cOGRecord.count({ where: { ...where, ...PRICE_DISCREPANCY_SUPPRESSED_WHERE } }),
    prisma.cOGRecord.aggregate({
      where: { ...where, savingsAmount: { lt: 0 } },
      _sum: { savingsAmount: true },
      _count: { _all: true },
    }),
    prisma.cOGRecord.aggregate({
      where: { ...where, savingsAmount: { gt: 0 } },
      _sum: { savingsAmount: true },
      _count: { _all: true },
    }),
  ])

  const overchargeAmount = -Number(overcharge._sum.savingsAmount ?? 0) || 0
  const underchargeAmount = Number(undercharge._sum.savingsAmount ?? 0) || 0

  return serialize({
    totalDiscrepancies,
    overcharges: {
      count: overcharge._count._all,
      amount: overchargeAmount,
    },
    undercharges: {
      count: undercharge._count._all,
      amount: underchargeAmount,
    },
    estimatedSavings: overchargeAmount,
    withoutDollarImpact: Math.max(
      0,
      totalDiscrepancies - overcharge._count._all - undercharge._count._all,
    ),
    pricedDiscrepancies: Math.max(0, totalDiscrepancies - heldForReview),
    heldForReview,
    rowCap: PRICE_DISCREPANCY_ROW_CAP,
    heldRowCap: PRICE_DISCREPANCY_HELD_ROW_CAP,
  })
}

export async function getPriceDiscrepancies(_facilityId?: string) {
  const { facility } = await requireFacility()

  const where = priceDiscrepancyWhere(facility.id)
  const include = { vendor: { select: { id: true, name: true } } } as const
  const [priced, suppressed] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: { ...where, NOT: PRICE_DISCREPANCY_SUPPRESSED_WHERE },
      include,
      orderBy: [
        { variancePercent: { sort: "desc", nulls: "last" } },
        { extendedPrice: { sort: "desc", nulls: "last" } },
        { id: "asc" },
      ],
      take: PRICE_DISCREPANCY_ROW_CAP,
    }),
    prisma.cOGRecord.findMany({
      where: { ...where, ...PRICE_DISCREPANCY_SUPPRESSED_WHERE },
      include,
      orderBy: [
        { extendedPrice: { sort: "desc", nulls: "last" } },
        { id: "asc" },
      ],
      take: PRICE_DISCREPANCY_HELD_ROW_CAP,
    }),
  ])
  const rows = [...priced, ...suppressed]

  return serialize(
    rows.map((r) => {
      const unitCost = Number(r.unitCost)
      const contractPrice = r.contractPrice != null ? Number(r.contractPrice) : null
      const priceDiscrepancyReason = cogRowPriceDiscrepancyReason(r)
      const variance =
        priceDiscrepancyReason == null && contractPrice != null && contractPrice > 0
          ? cogPriceVarianceBand(unitCost, contractPrice)
          : null
      return {
        id: r.id,
        invoiceId: "",
        invoiceNumber: r.poNumber ?? "",
        vendorName: r.vendorName ?? r.vendor?.name ?? "Unknown vendor",
        vendorId: r.vendorId ?? r.vendor?.id ?? "",
        itemDescription: r.inventoryDescription,
        vendorItemNo: r.vendorItemNo,
        invoicePrice: unitCost,
        contractPrice,
        variancePercent: variance
          ? Math.round(variance.variancePct * 100) / 100
          : priceDiscrepancyReason == null && r.variancePercent != null
            ? Number(r.variancePercent)
            : null,
        varianceBand: variance?.band ?? null,
        uomMismatch: r.uomMismatch,
        priceDiscrepancyReason,
        quantity: r.quantity,
        totalLineCost:
          r.extendedPrice != null ? Number(r.extendedPrice) : unitCost * r.quantity,
      }
    }),
  )
}

const SEVERITY_BAND_WHERE = {
  minor: { variancePercent: { gt: -2, lt: 2 } },
  moderate: {
    OR: [
      { variancePercent: { gte: 2, lt: 10 } },
      { variancePercent: { gt: -10, lte: -2 } },
    ],
  },
  major: {
    OR: [{ variancePercent: { gte: 10 } }, { variancePercent: { lte: -10 } }],
  },
} satisfies Record<string, Prisma.COGRecordWhereInput>

type PriceVarianceSeverity = keyof typeof SEVERITY_BAND_WHERE

const MAJOR_LINE_SAMPLE = 25

const MAJOR_LINE_SELECT = {
  id: true,
  poNumber: true,
  vendorId: true,
  vendorName: true,
  inventoryDescription: true,
  vendorItemNo: true,
  variancePercent: true,
  savingsAmount: true,
} satisfies Prisma.COGRecordSelect

const UNKNOWN_VENDOR = "Unknown vendor"

type SignedMoneyAggregate = {
  _sum: { savingsAmount: Prisma.Decimal | null }
  _count: { _all: number }
}

function priceVarianceBandBucket(
  lines: number,
  overcharge: SignedMoneyAggregate,
  undercharge: SignedMoneyAggregate,
) {
  return {
    lines,
    overchargeTotal: -Number(overcharge._sum.savingsAmount ?? 0) || 0,
    overchargeLines: overcharge._count._all,
    underchargeTotal: Number(undercharge._sum.savingsAmount ?? 0) || 0,
    underchargeLines: undercharge._count._all,
    withoutDollarImpact: Math.max(
      0,
      lines - overcharge._count._all - undercharge._count._all,
    ),
  }
}

export async function getPriceVarianceSeverityBreakdown(_facilityId?: string) {
  const { facility } = await requireFacility()
  const where = priceDiscrepancyWhere(facility.id)

  const band = (severity: PriceVarianceSeverity): Prisma.COGRecordWhereInput => ({
    ...where,
    ...SEVERITY_BAND_WHERE[severity],
    NOT: PRICE_DISCREPANCY_SUPPRESSED_WHERE,
  })
  const signedTotal = (
    scope: Prisma.COGRecordWhereInput,
    direction: "overcharge" | "undercharge",
  ) =>
    prisma.cOGRecord.aggregate({
      where: {
        ...scope,
        savingsAmount: direction === "overcharge" ? { lt: 0 } : { gt: 0 },
      },
      _sum: { savingsAmount: true },
      _count: { _all: true },
    })

  const [
    totalLines,
    minorLines,
    moderateLines,
    majorLines,
    minorOver,
    minorUnder,
    moderateOver,
    moderateUnder,
    majorOver,
    majorUnder,
    overchargeByVendor,
    underchargeByVendor,
    linesByVendor,
    majorLinesByVendor,
    topOvercharges,
    topDiscounts,
  ] = await Promise.all([
    prisma.cOGRecord.count({ where }),
    prisma.cOGRecord.count({ where: band("minor") }),
    prisma.cOGRecord.count({ where: band("moderate") }),
    prisma.cOGRecord.count({ where: band("major") }),
    signedTotal(band("minor"), "overcharge"),
    signedTotal(band("minor"), "undercharge"),
    signedTotal(band("moderate"), "overcharge"),
    signedTotal(band("moderate"), "undercharge"),
    signedTotal(band("major"), "overcharge"),
    signedTotal(band("major"), "undercharge"),
    prisma.cOGRecord.groupBy({
      by: ["vendorId"],
      where: { ...where, savingsAmount: { lt: 0 } },
      _sum: { savingsAmount: true },
      _count: { _all: true },
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorId"],
      where: { ...where, savingsAmount: { gt: 0 } },
      _sum: { savingsAmount: true },
      _count: { _all: true },
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorId"],
      where,
      _count: { _all: true },
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorId"],
      where: band("major"),
      _count: { _all: true },
    }),
    prisma.cOGRecord.findMany({
      where: { ...band("major"), savingsAmount: { lt: 0 } },
      select: MAJOR_LINE_SELECT,
      orderBy: { savingsAmount: "asc" },
      take: MAJOR_LINE_SAMPLE,
    }),
    prisma.cOGRecord.findMany({
      where: { ...band("major"), savingsAmount: { gt: 0 } },
      select: MAJOR_LINE_SELECT,
      orderBy: { savingsAmount: "desc" },
      take: MAJOR_LINE_SAMPLE,
    }),
  ])

  const vendorIds = [
    ...new Set(
      [
        ...overchargeByVendor,
        ...underchargeByVendor,
        ...linesByVendor,
        ...majorLinesByVendor,
      ]
        .map((group) => group.vendorId)
        .filter((id): id is string => id != null),
    ),
  ]
  const vendorRecords = vendorIds.length
    ? await prisma.vendor.findMany({
        where: { id: { in: vendorIds } },
        select: { id: true, name: true },
      })
    : []
  const vendorNameById = new Map(vendorRecords.map((v) => [v.id, v.name]))
  const nameFor = (vendorId: string | null, fallback?: string | null) =>
    (vendorId ? vendorNameById.get(vendorId) : null) ??
    fallback ??
    UNKNOWN_VENDOR

  type VendorBucket = {
    vendorId: string
    vendorName: string
    overchargeTotal: number
    overchargeLines: number
    underchargeTotal: number
    underchargeLines: number
    lines: number
    majorLines: number
  }
  const vendorBuckets = new Map<string, VendorBucket>()
  const bucketFor = (vendorId: string | null): VendorBucket => {
    const key = vendorId ?? ""
    const existing = vendorBuckets.get(key)
    if (existing) return existing
    const created: VendorBucket = {
      vendorId: key,
      vendorName: nameFor(vendorId),
      overchargeTotal: 0,
      overchargeLines: 0,
      underchargeTotal: 0,
      underchargeLines: 0,
      lines: 0,
      majorLines: 0,
    }
    vendorBuckets.set(key, created)
    return created
  }

  for (const group of linesByVendor) {
    bucketFor(group.vendorId).lines = group._count._all
  }
  for (const group of overchargeByVendor) {
    const bucket = bucketFor(group.vendorId)
    bucket.overchargeTotal = -Number(group._sum.savingsAmount ?? 0) || 0
    bucket.overchargeLines = group._count._all
  }
  for (const group of underchargeByVendor) {
    const bucket = bucketFor(group.vendorId)
    bucket.underchargeTotal = Number(group._sum.savingsAmount ?? 0) || 0
    bucket.underchargeLines = group._count._all
  }
  for (const group of majorLinesByVendor) {
    bucketFor(group.vendorId).majorLines = group._count._all
  }

  const vendors = [...vendorBuckets.values()].sort(
    (a, b) =>
      b.overchargeTotal - a.overchargeTotal ||
      b.majorLines - a.majorLines ||
      b.lines - a.lines ||
      a.vendorName.localeCompare(b.vendorName),
  )

  const majorLineSample = [...topOvercharges, ...topDiscounts]
    .map((r) => ({
      id: r.id,
      reference: r.poNumber ?? "",
      vendorId: r.vendorId ?? "",
      vendorName: nameFor(r.vendorId, r.vendorName),
      itemDescription: r.inventoryDescription,
      vendorItemNo: r.vendorItemNo,
      variancePercent:
        r.variancePercent != null ? Number(r.variancePercent) : null,
      dollarImpact: -Number(r.savingsAmount ?? 0) || 0,
    }))
    .sort((a, b) => Math.abs(b.dollarImpact) - Math.abs(a.dollarImpact))
    .slice(0, MAJOR_LINE_SAMPLE)

  return serialize({
    totalLines,
    bands: {
      minor: priceVarianceBandBucket(minorLines, minorOver, minorUnder),
      moderate: priceVarianceBandBucket(
        moderateLines,
        moderateOver,
        moderateUnder,
      ),
      major: priceVarianceBandBucket(majorLines, majorOver, majorUnder),
    },
    unbandedLines: Math.max(
      0,
      totalLines - minorLines - moderateLines - majorLines,
    ),
    vendors,
    majorLineSample,
    majorLineSampleSize: MAJOR_LINE_SAMPLE,
  })
}
