import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { resolveOverlayTierRate } from "@/lib/contracts/tier-rebate-label"
import {
  buildThresholdEvaluationWindows,
  computePerPeriodMarketShare,
} from "@/lib/contracts/recompute/threshold"
import { determineTier } from "@/lib/rebates/engine/shared/determine-tier"
import type { RebateTier } from "@/lib/rebates/engine/types"
import type { AccrualContract } from "./types"

export type MarketShareDisplayData = {
  shareByMonth: Map<string, number>
  windowEnds: Array<{
    termId: string
    month: string
    share: number
    tierAchieved: number
    rebatePercent: number
  }>
}

export async function computeMarketShareDisplayForContract(
  contract: AccrualContract,
  facilityIds: readonly string[],
  asOf: Date = new Date(),
): Promise<MarketShareDisplayData | null> {
  const msTerms = contract.terms.filter(
    (t) => t.termType === "market_share" && t.tiers.length > 0,
  )
  if (msTerms.length === 0) return null
  const vendorIds = contractVendorIds(contract)
  if (vendorIds.length === 0) return null

  const shareByMonth = new Map<string, number>()
  const windowEnds: MarketShareDisplayData["windowEnds"] = []
  for (const term of msTerms) {
    const grid = buildThresholdEvaluationWindows({
      contractEffectiveDate: contract.effectiveDate,
      contractExpirationDate: contract.expirationDate,
      effectiveStart: term.effectiveStart ?? null,
      effectiveEnd: term.effectiveEnd ?? null,
      evaluationPeriod: term.evaluationPeriod ?? null,
      today: asOf,
    })
    if (!grid) continue
    const windows = [...grid.windows]
    if (
      grid.openTail &&
      grid.openTail.periodStart.getTime() <= grid.end.getTime()
    ) {
      windows.push(grid.openTail)
    }
    if (windows.length === 0) continue
    const scopedCategoryNames =
      term.appliesTo === "specific_category" &&
      Array.isArray(term.categories) &&
      term.categories.length > 0
        ? Array.from(new Set(term.categories))
        : contract.productCategory?.name
          ? [contract.productCategory.name]
          : []
    const windowShares = await computePerPeriodMarketShare({
      facilityId: facilityIds,
      vendorIds,
      scopedCategoryNames,
      windows,
      queryStart: grid.start,
      queryEnd: grid.end,
    })
    const thresholdTiers: RebateTier[] = term.tiers.map((t) => ({
      tierNumber: t.tierNumber,
      tierName: t.tierName ?? null,
      thresholdMin: Number(t.spendMin ?? 0),
      thresholdMax:
        t.spendMax === null || t.spendMax === undefined
          ? null
          : Number(t.spendMax),
      rebateValue: Number(t.rebateValue ?? 0),
    }))
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i]
      const share = windowShares[i]?.share ?? 0
      const achieved = determineTier(share, thresholdTiers, "EXCLUSIVE")
      const tierAchieved = achieved?.tierNumber ?? 0
      const rebatePercent = resolveOverlayTierRate(term, tierAchieved)
      const last = new Date(
        Math.min(w.periodEnd.getTime(), grid.end.getTime()),
      )
      const cursor = new Date(
        Date.UTC(
          w.periodStart.getUTCFullYear(),
          w.periodStart.getUTCMonth(),
          1,
        ),
      )
      const lastMonth = new Date(
        Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), 1),
      )
      let endMonthKey: string | null = null
      while (cursor <= lastMonth) {
        const key = `${cursor.getUTCFullYear()}-${String(
          cursor.getUTCMonth() + 1,
        ).padStart(2, "0")}`
        shareByMonth.set(key, share)
        endMonthKey = key
        cursor.setUTCMonth(cursor.getUTCMonth() + 1)
      }
      if (endMonthKey) {
        windowEnds.push({
          termId: term.id,
          month: endMonthKey,
          share,
          tierAchieved,
          rebatePercent,
        })
      }
    }
  }
  return { shareByMonth, windowEnds }
}
