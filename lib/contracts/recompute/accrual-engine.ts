import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  applyAccrualWrites,
  withContractAccrualLock,
  type AccrualTx,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import {
  bucketAccrualsByCadence,
  buildEvaluationPeriodAccruals,
  buildMonthlyAccruals,
  type EvaluationPeriod,
  type MonthlySpend,
  type MultiTermTimelineRow,
  type PaymentCadence,
  type TermAccrualConfig,
  growthBaselineOptions,
} from "@/lib/contracts/accrual"
import type {
  RebateMethodName,
  TierLike,
} from "@/lib/rebates/calculate"
import {
  buildCategoryWhereClause,
  buildUnionCategoryWhereClause,
} from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import type { MarketShareCogRow } from "@/lib/contracts/market-share-filter"
import { scaleRebateValueForEngine } from "@/lib/rebates/calculate"
import { ENGINE_VERSION } from "@/lib/rebates/engine-version"
import {
  AUTO_ACCRUAL_PREFIX,
  AUTO_ACCRUAL_PREFIXES,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"

export interface RecomputeAccrualResult {
  deleted: number
  inserted: number
  sumEarned: number
  volumeTermsMissingCpt: string[]
  carveOutTermsMissingPricing: string[]
}

export class CollectedRowsChangedError extends Error {
  constructor(contractId: string) {
    super(
      `[recomputeAccrualForContract] collected rebate rows for ${contractId} changed while the accrual was computing`,
    )
    this.name = "CollectedRowsChangedError"
  }
}

const MAX_RECOMPUTE_ATTEMPTS = 3

export async function recomputeAccrualForContractWithFacility(
  contractId: string,
  facilityId: string,
): Promise<RecomputeAccrualResult> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await recomputeAccrualOnce(contractId, facilityId)
    } catch (err) {
      if (
        err instanceof CollectedRowsChangedError &&
        attempt < MAX_RECOMPUTE_ATTEMPTS
      ) {
        continue
      }
      throw err
    }
  }
}

function collectedSnapshotKey(
  rows: readonly { id: string; collectionDate: Date | null }[],
): string {
  return rows
    .map((r) => `${r.id}@${r.collectionDate?.toISOString() ?? ""}`)
    .sort()
    .join(",")
}

async function recomputeAccrualOnce(
  contractId: string,
  facilityId: string,
): Promise<RecomputeAccrualResult> {
  const contract = await prisma.contract.findUnique({
    where: contractOwnershipWhere(contractId, facilityId),
    include: {
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      capitalLineItems: {
        select: { paymentCadence: true },
        orderBy: { createdAt: "asc" },
      },
      productCategory: { select: { name: true } },
    },
  })

  if (!contract) {
    return {
      deleted: 0,
      inserted: 0,
      sumEarned: 0,
      volumeTermsMissingCpt: [],
      carveOutTermsMissingPricing: [],
    }
  }

  const vendorIds = contractVendorIds(contract)

  const isTieIn = contract.contractType === "tie_in"
  const preserveUserCollections = !isTieIn

  const volumeTermsMissingCpt = contract.terms
    .filter(
      (t) =>
        (t.termType === "volume_rebate" ||
          t.termType === "rebate_per_use" ||
          t.termType === "capitated_pricing_rebate") &&
        t.tiers.length > 0 &&
        (!Array.isArray(t.cptCodes) || t.cptCodes.length === 0) &&
        !contract.vendorId,
    )
    .map((t) => t.termName)

  const carveOutTerms = contract.terms.filter(
    (t) => t.termType === "carve_out",
  )
  let carveOutTermsMissingPricing: string[] = []
  if (carveOutTerms.length > 0) {
    const carvePricingCount = await prisma.contractPricing.count({
      where: { contractId, carveOutPercent: { not: null } },
    })
    if (carvePricingCount === 0) {
      carveOutTermsMissingPricing = carveOutTerms.map((t) => t.termName)
    }
  }

  const autoAccrualFamilyOr = AUTO_ACCRUAL_PREFIXES.map((p) => ({
    notes: { startsWith: p },
  }))
  const now = new Date()
  const futureWipe: Prisma.RebateWhereInput = {
    contractId,
    OR: autoAccrualFamilyOr,
    payPeriodEnd: { gt: now },
    ...(preserveUserCollections ? { collectionDate: null } : {}),
  }

  const familyWipe: Prisma.RebateWhereInput = {
    contractId,
    OR: autoAccrualFamilyOr,
    ...(preserveUserCollections ? { collectionDate: null } : {}),
  }

  const collectedFamilyWhere: Prisma.RebateWhereInput = {
    contractId,
    OR: AUTO_ACCRUAL_PREFIXES.map((p) => ({ notes: { startsWith: p } })),
    collectionDate: { not: null },
  }
  const collectedSelect = { id: true, collectionDate: true } as const
  const collectedBefore = preserveUserCollections
    ? collectedSnapshotKey(
        await prisma.rebate.findMany({
          where: collectedFamilyWhere,
          select: collectedSelect,
        }),
      )
    : ""

  const persist = (
    writes: readonly AccrualWrite[],
    afterWrite?: (tx: AccrualTx) => Promise<number>,
  ) =>
    withContractAccrualLock(contractId, async (tx) => {
      await tx.rebate.deleteMany({ where: futureWipe })
      const deleted = await tx.rebate.deleteMany({ where: familyWipe })
      for (const w of writes) {
        if (w.wipe) await tx.rebate.deleteMany({ where: w.wipe })
      }
      if (preserveUserCollections) {
        const collectedNow = await tx.rebate.findMany({
          where: collectedFamilyWhere,
          select: collectedSelect,
        })
        if (collectedSnapshotKey(collectedNow) !== collectedBefore) {
          throw new CollectedRowsChangedError(contractId)
        }
      }
      const inserted = await applyAccrualWrites(
        tx,
        writes.map((w) => ({ ...w, wipe: null })),
      )
      const spendSum = afterWrite ? await afterWrite(tx) : 0
      return { deleted: deleted.count, inserted, spendSum }
    })

  const SPEND_WRITER_SKIP_TYPES = new Set([
    "price_reduction",
    "market_share_price_reduction",
    "capitated_price_reduction",
    "locked_pricing",
    "volume_rebate",
    "rebate_per_use",
    "capitated_pricing_rebate",
    "po_rebate",
    "payment_rebate",
    "compliance_rebate",
    "market_share",
    "carve_out",
  ])
  const allTermsWithTiers = contract.terms.filter((t) => t.tiers.length > 0)
  const termsWithTiers = allTermsWithTiers.filter(
    (t) => !SPEND_WRITER_SKIP_TYPES.has(t.termType),
  )
  if (allTermsWithTiers.length === 0 && carveOutTerms.length === 0) {
    const { deleted } = await persist([])
    return {
      deleted,
      inserted: 0,
      sumEarned: 0,
      volumeTermsMissingCpt,
      carveOutTermsMissingPricing,
    }
  }

  const termScopes = termsWithTiers.map((term) => ({
    appliesTo: term.appliesTo,
    categories: term.categories,
  }))
  const hasSpendTerms = termsWithTiers.length > 0
  const cogCategoryUniverse = hasSpendTerms
    ? await facilityCogCategoryUniverse(facilityId)
    : []
  const unionCategoryWhere = buildUnionCategoryWhereClause(
    termScopes,
    cogCategoryUniverse,
  )

  const termConfigs: TermAccrualConfig[] = termsWithTiers.map((term) => {
    const tiers: TierLike[] = term.tiers.map((t) => {
      const isFixedRebate = t.rebateType === "fixed_rebate"
      return {
        tierNumber: t.tierNumber,
        tierName: t.tierName ?? null,
        spendMin: Number(t.spendMin),
        spendMax: t.spendMax ? Number(t.spendMax) : null,
        rebateValue: isFixedRebate
          ? 0
          : scaleRebateValueForEngine(t.rebateValue, t.rebateType),
        fixedRebateAmount: isFixedRebate ? Number(t.rebateValue) : null,
      }
    })
    const method: RebateMethodName = term.rebateMethod ?? "cumulative"
    const evaluationPeriod: EvaluationPeriod =
      term.evaluationPeriod === "monthly" ||
      term.evaluationPeriod === "quarterly" ||
      term.evaluationPeriod === "semi_annual" ||
      term.evaluationPeriod === "lifetime"
        ? term.evaluationPeriod
        : "annual"
    return {
      tiers,
      method,
      evaluationPeriod,
      effectiveStart: term.effectiveStart ?? null,
      effectiveEnd: term.effectiveEnd ?? null,
      spendBaseline:
        term.spendBaseline === null || term.spendBaseline === undefined
          ? null
          : Number(term.spendBaseline),
      baselineType: term.baselineType ?? null,
      termType: term.termType ?? null,
      growthOnly: term.growthOnly ?? false,
    }
  })

  const end = new Date(
    Math.min(new Date().getTime(), contract.expirationDate.getTime()),
  )

  const cogRecords = hasSpendTerms
    ? await prisma.cOGRecord.findMany({
        where: {
          facilityId: facilityId,
          vendorId: { in: vendorIds },
          transactionDate: { gte: contract.effectiveDate, lte: end },
          ...unionCategoryWhere,
        },
        select: {
          transactionDate: true,
          extendedPrice: true,
          category: true,
        },
      })
    : []

  const buildSeries = (
    rows: typeof cogRecords,
    categoryFilter: ReturnType<typeof buildCategoryWhereClause>,
  ): MonthlySpend[] => {
    const categoryIn = categoryFilter.category?.in ?? null
    const categorySet = categoryIn ? new Set(categoryIn) : null

    const byMonth = new Map<string, number>()
    for (const r of rows) {
      const d = r.transactionDate
      if (!d) continue
      if (categorySet && !categorySet.has(r.category ?? "")) continue
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
      byMonth.set(key, (byMonth.get(key) ?? 0) + Number(r.extendedPrice))
    }

    const series: MonthlySpend[] = []
    const cursor = new Date(
      Date.UTC(
        contract.effectiveDate.getUTCFullYear(),
        contract.effectiveDate.getUTCMonth(),
        1,
      ),
    )
    const lastMonth = new Date(
      Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1),
    )
    while (cursor <= lastMonth) {
      const key = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, "0")}`
      series.push({ month: key, spend: byMonth.get(key) ?? 0 })
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
    return series
  }

  const monthlyEvalIdx: number[] = []
  const periodEvalIdx: number[] = []
  termsWithTiers.forEach((_, idx) => {
    if (termConfigs[idx].evaluationPeriod === "monthly") {
      monthlyEvalIdx.push(idx)
    } else {
      periodEvalIdx.push(idx)
    }
  })

  const monthlyPerTermResults = monthlyEvalIdx.map((origIdx) => {
    const term = termsWithTiers[origIdx]
    const termScope = { appliesTo: term.appliesTo, categories: term.categories }
    const termCategoryWhere = buildCategoryWhereClause(
      termScope,
      cogCategoryUniverse,
    )
    const series = buildSeries(cogRecords, termCategoryWhere)
    const rows = buildMonthlyAccruals(
      series,
      termConfigs[origIdx].tiers,
      termConfigs[origIdx].method,
      termConfigs[origIdx].evaluationPeriod,
      growthBaselineOptions(termConfigs[origIdx]),
    )
    return { termIndex: origIdx, series, rows, config: termConfigs[origIdx] }
  })

  const monthsTimeline =
    monthlyPerTermResults[0]?.series.map((s) => s.month) ?? []

  const multiRows: MultiTermTimelineRow[] = monthsTimeline.map((month, i) => {
    let totalSpend = 0
    let totalAccrued = 0
    let bestTier = 0
    let bestPercent = 0
    let bestContribution = -1
    const contributions: MultiTermTimelineRow["termContributions"] = []

    const monthStart = monthKeyToDate(month)
    const monthEnd = monthKeyEndOfMonth(month)

    for (const { termIndex, rows, config, series } of monthlyPerTermResults) {
      const startOk =
        config.effectiveStart == null || config.effectiveStart <= monthEnd
      const endOk =
        config.effectiveEnd == null || config.effectiveEnd >= monthStart
      if (!startOk || !endOk) continue

      const row = rows[i]
      const entry = series[i]
      if (!row || !entry) continue

      totalSpend += entry.spend

      if (row.accruedAmount <= 0) continue
      totalAccrued += row.accruedAmount
      contributions.push({
        termIndex,
        accruedAmount: row.accruedAmount,
        tierAchieved: row.tierAchieved,
        rebatePercent: row.rebatePercent,
      })
      if (row.accruedAmount > bestContribution) {
        bestContribution = row.accruedAmount
        bestTier = row.tierAchieved
        bestPercent = row.rebatePercent
      }
    }

    return {
      month,
      spend: totalSpend,
      cumulativeSpend: totalSpend,
      accruedAmount: totalAccrued,
      tierAchieved: bestTier,
      rebatePercent: bestPercent,
      termContributions: contributions,
    }
  })

  const cadences = contract.capitalLineItems
    ?.map((i) => (i.paymentCadence ?? "monthly") as PaymentCadence)
    ?? []
  const primaryCadence: PaymentCadence = cadences.includes("monthly")
    ? "monthly"
    : cadences.includes("quarterly")
      ? "quarterly"
      : cadences[0] ?? "monthly"
  const cadenceBuckets = bucketAccrualsByCadence(multiRows, primaryCadence)

  const preservedCollected = preserveUserCollections
    ? await prisma.rebate.findMany({
        where: {
          contractId,
          collectionDate: { not: null },
          notes: { startsWith: AUTO_ACCRUAL_PREFIX },
        },
        select: { payPeriodStart: true, payPeriodEnd: true, notes: true },
      })
    : []
  const dateKey = (d: Date | string): string =>
    new Date(d).toISOString().slice(0, 10)
  const preservedKeys = new Set(
    preservedCollected.map(
      (r) => `${dateKey(r.payPeriodStart)}|${dateKey(r.payPeriodEnd)}`,
    ),
  )
  const periodKey = (start: Date, end: Date): string =>
    `${dateKey(start)}|${dateKey(end)}`

  const RATE_IN_NOTE = /@\s*(-?\d+(?:\.\d+)?)\s*%/
  const rateFromNote = (notes: string | null): number | null => {
    const m = notes ? RATE_IN_NOTE.exec(notes) : null
    if (!m) return null
    const n = Number(m[1])
    return Number.isFinite(n) ? n : null
  }
  const preservedTermKeys = new Set<string>()
  const preservedPeriodWide = new Set<string>()
  for (const r of preservedCollected) {
    const pk = `${dateKey(r.payPeriodStart)}|${dateKey(r.payPeriodEnd)}`
    const rate = rateFromNote(r.notes)
    if (rate === null) preservedPeriodWide.add(pk)
    else preservedTermKeys.add(`${pk}|${rate}`)
  }
  const isPreservedForTerm = (
    start: Date,
    end: Date,
    rebatePercent: number,
  ): boolean => {
    const pk = periodKey(start, end)
    if (preservedPeriodWide.has(pk)) return true
    return preservedTermKeys.has(`${pk}|${Number(rebatePercent)}`)
  }

  const toInsert: {
    contractId: string
    facilityId: string
    rebateEarned: number
    rebateCollected: number
    payPeriodStart: Date
    payPeriodEnd: Date
    collectionDate: Date | null
    notes: string
    engineVersion: string
    engineWarnings: string | null
  }[] = cadenceBuckets
    .filter((b) => !preservedKeys.has(periodKey(b.periodStart, b.periodEnd)))
    .map((b) => {
      const noteBody =
        b.termCount > 1
          ? `${b.termCount} terms combined on $${b.totalSpend.toFixed(2)} (${b.label})`
          : `${b.label} · tier ${b.tierAchieved} @ ${b.rebatePercent}% on $${b.totalSpend.toFixed(2)}`
      return {
        contractId,
        facilityId: facilityId,
        rebateEarned: b.rebateEarned,
        rebateCollected: isTieIn ? b.rebateEarned : 0,
        payPeriodStart: b.periodStart,
        payPeriodEnd: b.periodEnd,
        collectionDate: isTieIn ? b.periodEnd : null,
        notes: `${AUTO_ACCRUAL_PREFIX} ${noteBody}`,
        engineVersion: ENGINE_VERSION,
        engineWarnings: null,
      }
    })

  for (const origIdx of periodEvalIdx) {
    const term = termsWithTiers[origIdx]
    const config = termConfigs[origIdx]
    const termScope = { appliesTo: term.appliesTo, categories: term.categories }
    const termCategoryWhere = buildCategoryWhereClause(
      termScope,
      cogCategoryUniverse,
    )
    const series = buildSeries(cogRecords, termCategoryWhere)

    const windowAnchor = term.effectiveStart ?? contract.effectiveDate
    const endOfDayUTC = (d: Date) =>
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999)
    const termWindowEnd = term.effectiveEnd
      ? new Date(
          Math.min(now.getTime(), endOfDayUTC(term.effectiveEnd), endOfDayUTC(end)),
        )
      : new Date(Math.min(now.getTime(), endOfDayUTC(end)))

    const periodBuckets = buildEvaluationPeriodAccruals(
      series,
      config.tiers,
      config.method,
      config.evaluationPeriod,
      windowAnchor,
      {
        boundedUntil: termWindowEnd,
        ...growthBaselineOptions(config),
      },
    )

    for (const b of periodBuckets) {
      if (b.rebateEarned <= 0) continue
      if (isPreservedForTerm(b.periodStart, b.periodEnd, b.rebatePercent))
        continue
      const baseClause =
        b.growthBaselineApplied > 0
          ? `$${b.qualifyingSpend.toFixed(2)} (gross $${b.totalSpend.toFixed(2)} − $${b.growthBaselineApplied.toFixed(2)} growth baseline)`
          : `$${b.totalSpend.toFixed(2)}`
      const noteBody = `${b.label} · tier ${b.tierAchieved} @ ${b.rebatePercent}% on ${baseClause} (${config.evaluationPeriod}-eval)`
      toInsert.push({
        contractId,
        facilityId: facilityId,
        rebateEarned: b.rebateEarned,
        rebateCollected: isTieIn ? b.rebateEarned : 0,
        payPeriodStart: b.periodStart,
        payPeriodEnd: b.periodEnd,
        collectionDate: isTieIn ? b.periodEnd : null,
        notes: `${AUTO_ACCRUAL_PREFIX} ${noteBody}`,
        engineVersion: ENGINE_VERSION,
        engineWarnings: null,
      })
    }
  }

  const termWrites: AccrualWrite[] = []
  let volumeInserted = 0
  let volumeEarned = 0
  const volumeTerms = contract.terms.filter(
    (t) =>
      (t.termType === "volume_rebate" ||
        t.termType === "rebate_per_use" ||
        t.termType === "capitated_pricing_rebate") &&
      t.tiers.length > 0,
  )
  if (volumeTerms.length > 0) {
    const { computeVolumeAccrualForTerm } = await import(
      "@/lib/contracts/recompute/volume"
    )
    for (const term of volumeTerms) {
      try {
        const r = await computeVolumeAccrualForTerm({
          contractId,
          facilityId: facilityId,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          isTieIn,
          term: {
            id: term.id,
            cptCodes: term.cptCodes,
            vendorId: contract.vendorId,
          vendorIds,
            categories: term.categories ?? [],
            appliesTo: term.appliesTo ?? null,
            volumeType: term.volumeType ?? null,
            rebateMethod: term.rebateMethod ?? null,
            evaluationPeriod: term.evaluationPeriod ?? null,
            effectiveStart: term.effectiveStart ?? null,
            effectiveEnd: term.effectiveEnd ?? null,
            tiers: term.tiers,
          },
        })
        termWrites.push(r)
        volumeInserted += r.rows.length
        volumeEarned += r.sumEarned
      } catch (err) {
        console.error(
          `[recomputeAccrualForContract] volume-accrual term ${term.id} failed:`,
          err,
        )
        throw err
      }
    }
  }

  let poInserted = 0
  let poEarned = 0
  const poTerms = contract.terms.filter(
    (t) => t.termType === "po_rebate" && t.tiers.length > 0,
  )
  if (poTerms.length > 0) {
    const { computePoAccrualForTerm } = await import(
      "@/lib/contracts/recompute/po"
    )
    for (const term of poTerms) {
      try {
        const r = await computePoAccrualForTerm({
          contractId,
          vendorId: contract.vendorId,
          vendorIds,
          facilityId: facilityId,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          isTieIn,
          term: {
            id: term.id,
            rebateMethod: term.rebateMethod ?? null,
            evaluationPeriod: term.evaluationPeriod ?? null,
            effectiveStart: term.effectiveStart ?? null,
            effectiveEnd: term.effectiveEnd ?? null,
            tiers: term.tiers,
          },
        })
        termWrites.push(r)
        poInserted += r.rows.length
        poEarned += r.sumEarned
      } catch (err) {
        console.error(
          `[recomputeAccrualForContract] po-accrual term ${term.id} failed:`,
          err,
        )
        throw err
      }
    }
  }

  let carveOutInserted = 0
  let carveOutEarned = 0
  const carveOutDispatcherTerms = contract.terms.filter(
    (t) => t.termType === "carve_out",
  )
  if (carveOutDispatcherTerms.length > 0) {
    const { computeCarveOutAccrualForTerm } = await import(
      "@/lib/contracts/recompute/carve-out"
    )
    for (const term of carveOutDispatcherTerms) {
      try {
        const r = await computeCarveOutAccrualForTerm({
          contractId,
          vendorId: contract.vendorId,
          vendorIds,
          facilityId: facilityId,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          isTieIn,
          term: {
            id: term.id,
            evaluationPeriod: term.evaluationPeriod ?? null,
            effectiveStart: term.effectiveStart ?? null,
            effectiveEnd: term.effectiveEnd ?? null,
          },
        })
        termWrites.push(r)
        carveOutInserted += r.rows.length
        carveOutEarned += r.sumEarned
      } catch (err) {
        console.error(
          `[recomputeAccrualForContract] carve-out-accrual term ${term.id} failed:`,
          err,
        )
        throw err
      }
    }
  }

  let invoiceInserted = 0
  let invoiceEarned = 0
  const invoiceTerms = contract.terms.filter(
    (t) => t.termType === "payment_rebate" && t.tiers.length > 0,
  )
  if (invoiceTerms.length > 0) {
    const { computeInvoiceAccrualForTerm } = await import(
      "@/lib/contracts/recompute/invoice"
    )
    for (const term of invoiceTerms) {
      try {
        const r = await computeInvoiceAccrualForTerm({
          contractId,
          vendorId: contract.vendorId,
          vendorIds,
          facilityId: facilityId,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          isTieIn,
          term: {
            id: term.id,
            rebateMethod: term.rebateMethod ?? null,
            evaluationPeriod: term.evaluationPeriod ?? null,
            effectiveStart: term.effectiveStart ?? null,
            effectiveEnd: term.effectiveEnd ?? null,
            tiers: term.tiers,
          },
        })
        termWrites.push(r)
        invoiceInserted += r.rows.length
        invoiceEarned += r.sumEarned
      } catch (err) {
        console.error(
          `[recomputeAccrualForContract] invoice-accrual term ${term.id} failed:`,
          err,
        )
        throw err
      }
    }
  }

  let thresholdInserted = 0
  let thresholdEarned = 0
  const thresholdTerms = contract.terms.filter(
    (t) =>
      (t.termType === "compliance_rebate" || t.termType === "market_share") &&
      t.tiers.length > 0,
  )
  if (thresholdTerms.length > 0) {
    const { computeThresholdAccrualForTerm } = await import(
      "@/lib/contracts/recompute/threshold"
    )
    let marketShareCogCachePromise:
      | Promise<{
          cogRows: MarketShareCogRow[]
          contractCategoryMap: Map<string, string | null>
        }>
      | null = null
    const loadMarketShareCog = () => {
      if (marketShareCogCachePromise === null) {
        marketShareCogCachePromise = (async () => {
          const { start: since } = getTrailing12MonthWindow()
          const cogRows = await prisma.cOGRecord.findMany({
            where: {
              facilityId,
              transactionDate: { gte: since },
            },
            select: {
              vendorId: true,
              category: true,
              extendedPrice: true,
              contractId: true,
            },
          })
          const contractIds = Array.from(
            new Set(
              cogRows
                .map((r) => r.contractId)
                .filter((v): v is string => !!v),
            ),
          )
          const contractCategoryRows =
            contractIds.length > 0
              ? await prisma.contract.findMany({
                  where: { id: { in: contractIds } },
                  select: {
                    id: true,
                    productCategory: { select: { name: true } },
                  },
                })
              : []
          const contractCategoryMap = new Map<string, string | null>(
            contractCategoryRows.map((c) => [
              c.id,
              c.productCategory?.name ?? null,
            ]),
          )
          return { cogRows, contractCategoryMap }
        })()
      }
      return marketShareCogCachePromise
    }
    for (const term of thresholdTerms) {
      const metric: "complianceRate" | "currentMarketShare" =
        term.termType === "market_share"
          ? "currentMarketShare"
          : "complianceRate"
      let metricValue: number | null =
        metric === "currentMarketShare"
          ? contract.currentMarketShare === null ||
            contract.currentMarketShare === undefined
            ? null
            : Number(contract.currentMarketShare)
          : contract.complianceRate === null ||
              contract.complianceRate === undefined
            ? null
            : Number(contract.complianceRate)

      if (metric === "currentMarketShare" && metricValue == null) {
        try {
          const { cogRows, contractCategoryMap } =
            await loadMarketShareCog()
          const { computeCategoryMarketShare } = await import(
            "@/lib/contracts/market-share-filter"
          )
          if (contract.vendorId) {
            const result = computeCategoryMarketShare({
              rows: cogRows,
              contractCategoryMap,
              vendorId: vendorIds,
            })
            const top = result.rows[0]
            if (top) metricValue = top.sharePct
          }
        } catch (err) {
          console.warn(
            `[recomputeAccrualForContract] currentMarketShare derivation failed for ${contractId}:`,
            err,
          )
        }
      }
      try {
        const r = await computeThresholdAccrualForTerm({
          contractId,
          facilityId: facilityId,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          metric,
          metricValue,
          isTieIn,
          term: {
            id: term.id,
            evaluationPeriod: term.evaluationPeriod ?? null,
            effectiveStart: term.effectiveStart ?? null,
            effectiveEnd: term.effectiveEnd ?? null,
            termType: term.termType ?? null,
            vendorId: contract.vendorId,
          vendorIds,
            categoryName: contract.productCategory?.name ?? null,
            appliesTo: term.appliesTo ?? null,
            categories: term.categories ?? [],
            tiers: term.tiers,
            growthOnly: term.growthOnly ?? false,
            spendBaseline:
              term.spendBaseline === null || term.spendBaseline === undefined
                ? null
                : Number(term.spendBaseline),
          },
        })
        termWrites.push(r)
        thresholdInserted += r.rows.length
        thresholdEarned += r.sumEarned
      } catch (err) {
        console.error(
          `[recomputeAccrualForContract] threshold-accrual term ${term.id} (${metric}) failed:`,
          err,
        )
        throw err
      }
    }
  }

  if (
    toInsert.length === 0 &&
    volumeInserted === 0 &&
    poInserted === 0 &&
    thresholdInserted === 0 &&
    invoiceInserted === 0 &&
    carveOutInserted === 0
  ) {
    const { deleted } = await persist(termWrites)
    return {
      deleted,
      inserted: 0,
      sumEarned:
        volumeEarned +
        poEarned +
        thresholdEarned +
        invoiceEarned +
        carveOutEarned,
      volumeTermsMissingCpt,
      carveOutTermsMissingPricing,
    }
  }

  const spendWrite: AccrualWrite = { wipe: null, rows: toInsert, sumEarned: 0 }
  const persisted = await persist([...termWrites, spendWrite], async (tx) => {
    const sumAgg = await tx.rebate.aggregate({
      where: {
        contractId,
        notes: { startsWith: AUTO_ACCRUAL_PREFIX },
      },
      _sum: { rebateEarned: true },
    })
    return Number(sumAgg._sum.rebateEarned ?? 0)
  })
  const sumEarned =
    persisted.spendSum +
    volumeEarned +
    poEarned +
    thresholdEarned +
    invoiceEarned +
    carveOutEarned

  return {
    deleted: persisted.deleted,
    inserted: persisted.inserted,
    sumEarned,
    volumeTermsMissingCpt,
    carveOutTermsMissingPricing,
  }
}

function monthKeyToDate(key: string): Date {
  const [year, month] = key.split("-").map((n) => Number(n))
  return new Date(Date.UTC(year, month - 1, 1))
}

function monthKeyEndOfMonth(key: string): Date {
  const [year, month] = key.split("-").map((n) => Number(n))
  return new Date(Date.UTC(year, month, 0))
}
