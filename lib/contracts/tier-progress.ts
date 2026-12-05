import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"
import {
  calculateCumulative,
  calculateMarginal,
  toEngineRebateUnits,
  type TierLike,
  type RebateMethodName,
} from "@/lib/rebates/calculate"
import type { RebateType } from "@/lib/generated/prisma/client"

export interface StoredTierForProgress {
  tierNumber: number
  tierName?: string | null
  spendMin: number | string | { toString(): string }
  spendMax?: number | string | { toString(): string } | null
  rebateType: RebateType
  rebateValue: number | string | { toString(): string }
}

export function tierProgressEngineTiers(tiers: StoredTierForProgress[]): TierLike[] {
  return tiers.map((t) => {
    const units = toEngineRebateUnits(t.rebateValue, t.rebateType)
    return {
      tierNumber: t.tierNumber,
      tierName: t.tierName ?? null,
      spendMin: Number(t.spendMin),
      spendMax: t.spendMax ? Number(t.spendMax) : null,
      rebateValue: units.rebateValue,
      fixedRebateAmount: units.fixedRebateAmount,
    }
  })
}

export interface TierProgressTierInfo {
  tierNumber: number
  tierName: string | null
  spendMin: number
  spendMax: number | null
  rebateValue: number
}

export interface TierProgressResult {
  currentTier: TierProgressTierInfo | null
  nextTier: TierProgressTierInfo | null
  progressPercent: number
  amountToNextTier: number
  projectedAdditionalRebate: number
}

function n(v: TierLike["spendMin"]): number {
  return typeof v === "number" ? v : Number(v)
}

function nullable(v: TierLike["spendMax"]): number | null {
  if (v === null || v === undefined) return null
  return typeof v === "number" ? v : Number(v)
}

function toInfo(t: TierLike): TierProgressTierInfo {
  return {
    tierNumber: t.tierNumber,
    tierName: t.tierName ?? null,
    spendMin: n(t.spendMin),
    spendMax: nullable(t.spendMax),
    rebateValue: n(t.rebateValue),
  }
}

export function calculateTierProgress(
  currentSpend: number,
  tiers: TierLike[],
  method: RebateMethodName = "cumulative",
): TierProgressResult {
  if (tiers.length === 0) {
    return {
      currentTier: null,
      nextTier: null,
      progressPercent: 0,
      amountToNextTier: 0,
      projectedAdditionalRebate: 0,
    }
  }

  const sorted = [...tiers].sort((a, b) => n(a.spendMin) - n(b.spendMin))

  const lowestMin = n(sorted[0].spendMin)
  if (currentSpend < lowestMin) {
    const firstTier = toInfo(sorted[0])
    return {
      currentTier: null,
      nextTier: firstTier,
      progressPercent:
        lowestMin > 0
          ? Math.min(100, (currentSpend / lowestMin) * 100)
          : 0,
      amountToNextTier: Math.max(0, lowestMin - currentSpend),
      projectedAdditionalRebate: 0,
    }
  }

  const resolved = resolveTierBy(
    currentSpend,
    sorted,
    (t) => n(t.spendMin),
    "EXCLUSIVE",
  )
  const currentIdx = resolved ? sorted.indexOf(resolved) : 0

  const currentTier = toInfo(sorted[currentIdx])
  const nextTier =
    currentIdx < sorted.length - 1 ? toInfo(sorted[currentIdx + 1]) : null

  if (!nextTier) {
    return {
      currentTier,
      nextTier: null,
      progressPercent: 100,
      amountToNextTier: 0,
      projectedAdditionalRebate: 0,
    }
  }

  const bracketStart = currentTier.spendMin
  const bracketEnd = nextTier.spendMin
  const progressPercent = Math.max(
    0,
    Math.min(
      100,
      ((currentSpend - bracketStart) / (bracketEnd - bracketStart)) * 100,
    ),
  )
  const amountToNextTier = Math.max(0, bracketEnd - currentSpend)

  const engine = method === "marginal" ? calculateMarginal : calculateCumulative
  const rebateNow = engine(currentSpend, tiers).rebateEarned
  const rebateAtNextTier = engine(bracketEnd, tiers).rebateEarned
  const projectedAdditionalRebate = Math.max(0, rebateAtNextTier - rebateNow)

  return {
    currentTier,
    nextTier,
    progressPercent,
    amountToNextTier,
    projectedAdditionalRebate,
  }
}
