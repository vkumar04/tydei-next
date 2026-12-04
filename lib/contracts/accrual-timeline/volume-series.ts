import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { volumeGrowthBaseline } from "@/lib/contracts/recompute/volume-shared"
import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  buildCategoryWhereClause,
  buildUnionCategoryWhereClause,
} from "@/lib/contracts/cog-category-filter"
import {
  spendBasisWhere,
  type SpendBasis,
  isCarvedOutSpendRow,
  type CarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import { resolveOverlayTierRate } from "@/lib/contracts/tier-rebate-label"
import {
  computeVolumeTierRebate,
  currentOpenVolumeWindow,
  normalizeVolumeTiers,
  selectAchievedVolumeTier,
} from "@/lib/contracts/recompute/volume"
import type {
  AccrualContract,
  InProgressVolumeByTermMonth,
  OverlayRebateRow,
  VolumeDisplayByTermMonth,
} from "./types"

export async function buildVolumeSeriesState(ctx: {
  contract: AccrualContract
  facilityIds: readonly string[]
  end: Date
  isVolumeRebate: boolean
  termsWithTiers: AccrualContract["terms"]
  cogCategoryUniverse: string[]
  overlayRebateRows: OverlayRebateRow[]
  carveOutExclusion?: CarveOutSpendExclusion | null
  asOf?: Date
  spendBasis: SpendBasis
}): Promise<{
  volumeByMonth: Map<string, number>
  volumeUnitsByTermMonth: Map<string, Map<string, number>>
  volumeSpendByTermMonth: Map<string, Map<string, number>>
  paidVolumeByTermMonth: Map<string, Map<string, { count: number; spend: number }>>
  inProgressVolumeByTermMonth: InProgressVolumeByTermMonth
  volumeDisplayByTermMonth: VolumeDisplayByTermMonth
}> {
  const {
    contract,
    facilityIds,
    end,
    isVolumeRebate,
    termsWithTiers,
    cogCategoryUniverse,
    overlayRebateRows,
  } = ctx

  const volumeByMonth = new Map<string, number>()
  const volumeUnitsByTermMonth = new Map<string, Map<string, number>>()
  const volumeSpendByTermMonth = new Map<string, Map<string, number>>()
  const paidVolumeByTermMonth = new Map<
    string,
    Map<string, { count: number; spend: number }>
  >()
  if (isVolumeRebate) {
    const volumeTerms = termsWithTiers.filter(
      (t) => t.termType === "volume_rebate",
    )
    const cptVolumeTerms = volumeTerms.filter(
      (t) => Array.isArray(t.cptCodes) && t.cptCodes.length > 0,
    )
    const cogVolumeTerms = volumeTerms.filter(
      (t) => !t.cptCodes || t.cptCodes.length === 0,
    )

    if (cptVolumeTerms.length > 0) {
      const cases = await prisma.case.findMany({
        where: {
          ...cogFacilityWhere(facilityIds),
          dateOfSurgery: { gte: contract.effectiveDate, lte: end },
        },
        select: {
          id: true,
          dateOfSurgery: true,
          procedures: { select: { cptCode: true } },
        },
      })
      for (const term of cptVolumeTerms) {
        const allowed = new Set(term.cptCodes)
        const seenPerMonth = new Map<string, Set<string>>()
        for (const c of cases) {
          const d = c.dateOfSurgery
          if (!d) continue
          if (term.effectiveStart && d < term.effectiveStart) continue
          if (term.effectiveEnd && d > term.effectiveEnd) continue
          const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
          let seen = seenPerMonth.get(key)
          if (!seen) {
            seen = new Set<string>()
            seenPerMonth.set(key, seen)
          }
          for (const p of c.procedures) {
            if (!allowed.has(p.cptCode)) continue
            seen.add(`case:${c.id}|cpt:${p.cptCode}`)
          }
        }
        const termUnits = new Map<string, number>()
        for (const [m, set] of seenPerMonth) {
          volumeByMonth.set(m, (volumeByMonth.get(m) ?? 0) + set.size)
          termUnits.set(m, set.size)
        }
        volumeUnitsByTermMonth.set(term.id, termUnits)
      }
    }

    if (cogVolumeTerms.length > 0) {
      const unionWhereForVolume = buildUnionCategoryWhereClause(
        cogVolumeTerms.map((t) => ({
          appliesTo: t.appliesTo,
          categories: t.categories,
        })),
        cogCategoryUniverse,
      )
      const cogVolRows = await prisma.cOGRecord.findMany({
        where: {
          ...cogFacilityWhere(facilityIds),
          ...spendBasisWhere(ctx.spendBasis, { id: contract.id, vendorIds: contractVendorIds(contract) }),
          transactionDate: { gte: contract.effectiveDate, lte: end },
          ...unionWhereForVolume,
        },
        select: {
          transactionDate: true,
          quantity: true,
          extendedPrice: true,
          category: true,
          vendorItemNo: true,
        },
      })
      const exclusion = ctx.carveOutExclusion ?? null
      for (const term of cogVolumeTerms) {
        const termScope = {
          appliesTo: term.appliesTo,
          categories: term.categories,
        }
        const where = buildCategoryWhereClause(termScope, cogCategoryUniverse)
        const categoryIn = where.category?.in ?? null
        const categorySet = categoryIn ? new Set(categoryIn) : null
        const termUnits = new Map<string, number>()
        const termSpend = new Map<string, number>()
        const termPaid = new Map<string, { count: number; spend: number }>()
        for (const r of cogVolRows) {
          const d = r.transactionDate
          if (!d) continue
          if (term.effectiveStart && d < term.effectiveStart) continue
          if (term.effectiveEnd && d > term.effectiveEnd) continue
          if (categorySet && !categorySet.has(r.category ?? "")) continue
          const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
          volumeByMonth.set(key, (volumeByMonth.get(key) ?? 0) + (r.quantity ?? 0))
          termUnits.set(key, (termUnits.get(key) ?? 0) + (r.quantity ?? 0))
          const dollars = r.extendedPrice == null ? 0 : Number(r.extendedPrice)
          termSpend.set(key, (termSpend.get(key) ?? 0) + dollars)
          if (!isCarvedOutSpendRow(r, exclusion)) {
            const paid = termPaid.get(key) ?? { count: 0, spend: 0 }
            paid.count += r.quantity ?? 0
            paid.spend += dollars
            termPaid.set(key, paid)
          }
        }
        volumeUnitsByTermMonth.set(term.id, termUnits)
        volumeSpendByTermMonth.set(term.id, termSpend)
        paidVolumeByTermMonth.set(term.id, termPaid)
      }
    }
  }

  const inProgressVolumeByTermMonth = new Map<
    string,
    Map<
      string,
      { accrued: number; tierAchieved: number; rebatePercent: number }
    >
  >()
  if (isVolumeRebate) {
    for (const term of termsWithTiers) {
      if (term.termType !== "volume_rebate") continue
      if (term.volumeType === "purchase_order") continue
      const termUnits = volumeUnitsByTermMonth.get(term.id)
      if (!termUnits) continue
      const window = currentOpenVolumeWindow({
        contractEffectiveDate: contract.effectiveDate,
        contractExpirationDate: contract.expirationDate,
        effectiveStart: term.effectiveStart,
        effectiveEnd: term.effectiveEnd,
        evaluationPeriod: term.evaluationPeriod,
        today: ctx.asOf,
      })
      if (!window) continue
      const termOverlayPrefix = `[auto-volume-accrual] term:${term.id}`
      let latestOverlayEnd: Date | null = null
      for (const cr of overlayRebateRows) {
        if (!cr.payPeriodEnd) continue
        if (!cr.notes?.startsWith(termOverlayPrefix)) continue
        if (!latestOverlayEnd || cr.payPeriodEnd > latestOverlayEnd) {
          latestOverlayEnd = cr.payPeriodEnd
        }
      }
      const latestOverlayMonth = latestOverlayEnd
        ? `${latestOverlayEnd.getUTCFullYear()}-${String(
            latestOverlayEnd.getUTCMonth() + 1,
          ).padStart(2, "0")}`
        : null

      const sortedTiers = normalizeVolumeTiers(term.tiers)
      const termSpend = volumeSpendByTermMonth.get(term.id)
      const termPaid = paidVolumeByTermMonth.get(term.id)
      const out = new Map<
        string,
        { accrued: number; tierAchieved: number; rebatePercent: number }
      >()
      let cumulativeUnits = 0
      let cumulativeSpend = 0
      const cumulativePaid = { count: 0, spend: 0 }
      let prevWindowToDate = 0
      const horizon = new Date(
        Math.min(end.getTime(), window.windowEnd.getTime()),
      )
      const cursor = new Date(
        Date.UTC(
          window.windowStart.getUTCFullYear(),
          window.windowStart.getUTCMonth(),
          1,
        ),
      )
      const lastMonth = new Date(
        Date.UTC(horizon.getUTCFullYear(), horizon.getUTCMonth(), 1),
      )
      while (cursor <= lastMonth) {
        const key = `${cursor.getUTCFullYear()}-${String(
          cursor.getUTCMonth() + 1,
        ).padStart(2, "0")}`
        const monthUnits = termUnits.get(key) ?? 0
        const monthSpend = termSpend?.get(key) ?? 0
        const monthPaid = termPaid
          ? (termPaid.get(key) ?? { count: 0, spend: 0 })
          : { count: monthUnits, spend: monthSpend }
        cumulativeUnits += monthUnits
        cumulativeSpend += monthSpend
        cumulativePaid.count += monthPaid.count
        cumulativePaid.spend += monthPaid.spend
        const { achieved, rebateEarned } = computeVolumeTierRebate(
          sortedTiers,
          cumulativeUnits,
          cumulativeSpend,
          term.rebateMethod,
          { ...cumulativePaid },
          volumeGrowthBaseline({
            volumeBaseline: term.volumeBaseline ?? null,
            growthOnly: term.growthOnly ?? false,
          }),
        )
        const delta = rebateEarned - prevWindowToDate
        prevWindowToDate = rebateEarned
        const coveredByOverlay =
          latestOverlayMonth !== null && key <= latestOverlayMonth
        if (!coveredByOverlay && delta !== 0) {
          out.set(key, {
            accrued: delta,
            tierAchieved: achieved?.tierNumber ?? 0,
            rebatePercent: resolveOverlayTierRate(
              term,
              achieved?.tierNumber ?? 0,
            ),
          })
        }
        cursor.setUTCMonth(cursor.getUTCMonth() + 1)
      }
      if (out.size > 0) inProgressVolumeByTermMonth.set(term.id, out)
    }
  }

  const volumeDisplayByTermMonth = new Map<
    string,
    Map<
      string,
      {
        tierAchieved: number
        rebatePercent: number
        rebateType: string | null
        rebateValue: number
      }
    >
  >()
  if (isVolumeRebate) {
    for (const term of termsWithTiers) {
      if (term.termType !== "volume_rebate") continue
      if (term.volumeType === "purchase_order") continue
      const termUnits = volumeUnitsByTermMonth.get(term.id)
      if (!termUnits) continue
      const sortedTiers = normalizeVolumeTiers(term.tiers)
      const termStartMs = Math.max(
        contract.effectiveDate.getTime(),
        term.effectiveStart?.getTime() ?? -Infinity,
      )
      const horizonMs = Math.min(
        end.getTime(),
        term.effectiveEnd?.getTime() ?? Infinity,
      )
      if (horizonMs < termStartMs) continue
      const out = new Map<
        string,
        {
          tierAchieved: number
          rebatePercent: number
          rebateType: string | null
          rebateValue: number
        }
      >()
      const termStart = new Date(termStartMs)
      const horizon = new Date(horizonMs)
      const cursor = new Date(
        Date.UTC(termStart.getUTCFullYear(), termStart.getUTCMonth(), 1),
      )
      const lastMonth = new Date(
        Date.UTC(horizon.getUTCFullYear(), horizon.getUTCMonth(), 1),
      )
      let windowStartMs: number | null = null
      let windowUnits = 0
      while (cursor <= lastMonth) {
        const key = `${cursor.getUTCFullYear()}-${String(
          cursor.getUTCMonth() + 1,
        ).padStart(2, "0")}`
        const probe = new Date(Math.max(cursor.getTime(), termStartMs) + 1)
        const window = currentOpenVolumeWindow({
          contractEffectiveDate: contract.effectiveDate,
          contractExpirationDate: contract.expirationDate,
          effectiveStart: term.effectiveStart,
          effectiveEnd: term.effectiveEnd,
          evaluationPeriod: term.evaluationPeriod,
          today: probe,
        })
        if (window) {
          if (windowStartMs !== window.windowStart.getTime()) {
            windowStartMs = window.windowStart.getTime()
            windowUnits = 0
          }
          windowUnits += termUnits.get(key) ?? 0
          const achieved = selectAchievedVolumeTier(sortedTiers, windowUnits)
          out.set(key, {
            tierAchieved: achieved?.tierNumber ?? 0,
            rebatePercent: resolveOverlayTierRate(
              term,
              achieved?.tierNumber ?? 0,
            ),
            rebateType: achieved?.rebateType ?? null,
            rebateValue: achieved?.rebateValue ?? 0,
          })
        }
        cursor.setUTCMonth(cursor.getUTCMonth() + 1)
      }
      if (out.size > 0) volumeDisplayByTermMonth.set(term.id, out)
    }
  }

  return {
    volumeByMonth,
    volumeUnitsByTermMonth,
    volumeSpendByTermMonth,
    paidVolumeByTermMonth,
    inProgressVolumeByTermMonth,
    volumeDisplayByTermMonth,
  }
}
