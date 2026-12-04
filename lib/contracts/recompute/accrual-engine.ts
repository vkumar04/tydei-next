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
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import {
  bucketAccrualsByCadence,
  buildEvaluationPeriodAccruals,
  buildWindowedMonthlyAccruals,
  type EvaluationPeriod,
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
  AUTO_TRUE_UP_PREFIX,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  accrualSpendWhere,
  excludeCarvedOutSpend,
  loadCarveOutSpendExclusion,
  spendWithin,
} from "@/lib/contracts/accrual-spend-filter"
import {
  loadPreservedCollectedPeriods,
  reconcileWithCollected,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import {
  accrualWindowEnd,
  buildAccrualWindows,
  type AccrualWindow,
} from "@/lib/contracts/recompute/accrual-windows"
import { escapedStartsWith } from "@/lib/db/insensitive-equals"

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
  callerFacilityId: string,
): Promise<RecomputeAccrualResult> {
  const contract = await prisma.contract.findUnique({
    where: contractOwnershipWhere(contractId, callerFacilityId),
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
      contractFacilities: { select: { facilityId: true } },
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

  const facilityIds = contractAccrualFacilityIds(contract, callerFacilityId)
  const facilityId = facilityIds[0]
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
    notes: escapedStartsWith(p),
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
    OR: AUTO_ACCRUAL_PREFIXES.map((p) => ({ notes: escapedStartsWith(p) })),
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
    ? await facilityCogCategoryUniverse(facilityIds)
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

  const end = accrualWindowEnd(contract.expirationDate, now)

  const carveOutExclusion = await loadCarveOutSpendExclusion(
    contractId,
    contract.terms,
  )

  const cogRecords = hasSpendTerms
    ? await prisma.cOGRecord.findMany({
        where: {
          ...cogFacilityWhere(facilityIds),
          ...accrualSpendWhere({ id: contractId, vendorIds }),
          transactionDate: { gte: contract.effectiveDate, lte: end },
          ...unionCategoryWhere,
        },
        select: {
          transactionDate: true,
          extendedPrice: true,
          category: true,
          vendorItemNo: true,
        },
      })
    : []
  const paidCogRecords = excludeCarvedOutSpend(cogRecords, carveOutExclusion)

  const categorySetFor = (term: (typeof termsWithTiers)[number]) => {
    const categoryIn =
      buildCategoryWhereClause(
        { appliesTo: term.appliesTo, categories: term.categories },
        cogCategoryUniverse,
      ).category?.in ?? null
    return categoryIn ? new Set(categoryIn) : null
  }

  const cadences = contract.capitalLineItems
    ?.map((i) => (i.paymentCadence ?? "monthly") as PaymentCadence)
    ?? []
  const primaryCadence: PaymentCadence = cadences.includes("monthly")
    ? "monthly"
    : cadences.includes("quarterly")
      ? "quarterly"
      : cadences[0] ?? "monthly"

  const spendTermIds = termsWithTiers.map((t) => t.id)
  const preservedCollected = await loadPreservedCollectedPeriods({
    contractId,
    termIds: spendTermIds,
    legacyNotesPrefix: AUTO_ACCRUAL_PREFIX,
    isTieIn: !preserveUserCollections,
  })

  const spendRow = (
    termId: string | null,
    rebateEarned: number,
    periodStart: Date,
    periodEnd: Date,
    noteBody: string,
  ): AccrualCandidate => ({
    termId,
    periodStart,
    periodEnd,
    rebateEarned,
    emit: true,
    row: {
      contractId,
      facilityId,
      rebateEarned,
      rebateCollected: isTieIn ? rebateEarned : 0,
      payPeriodStart: periodStart,
      payPeriodEnd: periodEnd,
      collectionDate: isTieIn ? periodEnd : null,
      notes: `${AUTO_ACCRUAL_PREFIX} ${noteBody}`,
      engineVersion: ENGINE_VERSION,
      engineWarnings: null,
    },
  })

  const spendCandidates: AccrualCandidate[] = []

  termsWithTiers.forEach((term, termIndex) => {
    const config = termConfigs[termIndex]
    const categorySet = categorySetFor(term)
    const grid = buildAccrualWindows({
      contractEffectiveDate: contract.effectiveDate,
      contractExpirationDate: contract.expirationDate,
      effectiveStart: term.effectiveStart,
      effectiveEnd: term.effectiveEnd,
      evaluationPeriod: config.evaluationPeriod,
      asOf: now,
    })
    if (!grid) return
    const windowSpend =
      (rows: typeof cogRecords) =>
      (w: AccrualWindow): number =>
        spendWithin(
          rows,
          categorySet,
          new Date(Math.max(w.periodStart.getTime(), grid.start.getTime())),
          new Date(Math.min(w.periodEnd.getTime(), end.getTime())),
        )
    const spendForWindow = windowSpend(cogRecords)
    const paidSpendForWindow = windowSpend(paidCogRecords)

    if (config.evaluationPeriod === "monthly") {
      const monthWindows = grid.openTail
        ? [...grid.windows, grid.openTail]
        : grid.windows
      const rows: MultiTermTimelineRow[] = buildWindowedMonthlyAccruals(
        monthWindows,
        { qualifying: spendForWindow, paying: paidSpendForWindow },
        config.tiers,
        config.method,
        growthBaselineOptions(config),
      ).map((row) => ({
        ...row,
        termContributions:
          row.accruedAmount > 0
            ? [
                {
                  termIndex,
                  accruedAmount: row.accruedAmount,
                  tierAchieved: row.tierAchieved,
                  rebatePercent: row.rebatePercent,
                },
              ]
            : [],
      }))
      for (const b of bucketAccrualsByCadence(rows, primaryCadence)) {
        spendCandidates.push(
          spendRow(
            term.id,
            b.rebateEarned,
            b.periodStart,
            b.periodEnd,
            `${b.label} · tier ${b.tierAchieved} @ ${b.rebatePercent}% on $${b.totalSpend.toFixed(2)}`,
          ),
        )
      }
      return
    }

    const periodBuckets = buildEvaluationPeriodAccruals(
      [],
      config.tiers,
      config.method,
      config.evaluationPeriod,
      grid.start,
      {
        windows: grid.windows,
        spendForWindow,
        paidSpendForWindow,
        ...growthBaselineOptions(config),
      },
    )

    for (const b of periodBuckets) {
      const grossClause =
        b.growthBaselineApplied > 0
          ? `$${b.qualifyingSpend.toFixed(2)} (gross $${b.totalSpend.toFixed(2)} − $${b.growthBaselineApplied.toFixed(2)} growth baseline)`
          : `$${b.totalSpend.toFixed(2)}`
      const baseClause =
        Math.abs(b.paidSpend - b.totalSpend) >= 0.005
          ? `${grossClause}, paid on $${b.paidSpend.toFixed(2)} non-carved`
          : grossClause
      const stubClause = b.coverage < 1 ? `, thresholds × ${b.coverage.toFixed(4)}` : ""
      const noteBody = `${b.label} · tier ${b.tierAchieved} @ ${b.rebatePercent}% on ${baseClause} (${config.evaluationPeriod}-eval${stubClause})`
      spendCandidates.push({
        ...spendRow(term.id, b.rebateEarned, b.periodStart, b.periodEnd, noteBody),
        emit: b.rebateEarned > 0,
      })
    }
  })

  const toInsert = reconcileWithCollected(spendCandidates, preservedCollected, now).rows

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
          facilityId,
          facilityIds,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          asOf: now,
          isTieIn,
          carveOutExclusion,
          term: {
            id: term.id,
            cptCodes: term.cptCodes,
            vendorId: contract.vendorId,
          vendorIds,
            categories: term.categories ?? [],
            appliesTo: term.appliesTo ?? null,
            volumeType: term.volumeType ?? null,
            rebateMethod: term.rebateMethod ?? null,
            volumeBaseline: term.volumeBaseline ?? null,
            growthOnly: term.growthOnly ?? false,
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
          facilityId,
          facilityIds,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          asOf: now,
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
          facilityId,
          facilityIds,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          asOf: now,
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
          facilityId,
          facilityIds,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          asOf: now,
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
              ...cogFacilityWhere(facilityIds),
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
          facilityId,
          facilityIds,
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          asOf: now,
          metric,
          metricValue,
          isTieIn,
          carveOutExclusion,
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
        OR: [
          { notes: escapedStartsWith(AUTO_ACCRUAL_PREFIX) },
          {
            notes: escapedStartsWith(AUTO_TRUE_UP_PREFIX),
            OR: [{ termId: { in: spendTermIds } }, { termId: null }],
          },
        ],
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
