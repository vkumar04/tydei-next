/**
 * Pure-function rebate-forecast engine.
 *
 * Extracted from `lib/actions/analytics/rebate-forecast.ts` so the math
 * is testable + oracle-able without going through `requireContractScope`
 * or Prisma. The server action handles auth + DB fetching, then hands a
 * windowed `monthlySpend` Map and `terms` array here for projection.
 *
 * No `"use server"` — this is a leaf module callable from anywhere
 * (including Vitest unit tests).
 */
import {
  linearRegression,
  seasonalDecompose,
} from "@/lib/analysis/forecasting"
import { roundToCents } from "@/lib/money/round"
import type { RebateType } from "@/lib/generated/prisma/client"
import { toEngineRebateUnits } from "@/lib/rebates/calculate"
import { resolveTier } from "@/lib/rebates/engine/shared/determine-tier"

export interface RebateForecastPoint {
  period: string
  spend: number
  isForecast: boolean
  cumulativeYtdSpend: number
  achievedTier: number
  achievedRatePct: number
  rebateForPeriod: number
}

export interface RebateForecast {
  history: RebateForecastPoint[]
  forecast: RebateForecastPoint[]
  trend: "increasing" | "decreasing" | "stable"
  growthRatePct: number
  confidencePct: number
}

export interface ForecastTermLike {
  termType: string
  tiers: ReadonlyArray<{
    tierNumber: number
    spendMin: number | string | { toString(): string }
    rebateValue: number | string | { toString(): string }
    rebateType: RebateType
  }>
}

const SPEND_BASED_TERM_TYPES = new Set(["spend_rebate", "tie_in"])

export interface ComputeRebateForecastInput {
  /** YYYY-MM → spend $ for that month. Must contain at least 3 months
   *  for a meaningful projection; less returns an empty forecast. */
  monthlySpend: Map<string, number>
  /** Contract terms (in createdAt order). The engine picks the first
   *  spend-based term with tiers; falls back to first term with tiers,
   *  then the first term. */
  terms: ReadonlyArray<ForecastTermLike>
  /** How many months of forecast to project. Default 12. */
  forecastMonths?: number
  /**
   * Flat carve-out rate (decimal, e.g. 0.03 = 3%). When > 0, the engine
   * bypasses the tier ladder and applies this rate to every history +
   * forecast point's spend. Carve-out terms have no tiers, so the tier
   * projection would otherwise return $0. Derived by the caller from
   * ContractPricing.carveOutPercent (see rebate-forecast.ts).
   */
  carveOutEffectiveRate?: number
}

export function computeRebateForecast(
  input: ComputeRebateForecastInput,
): RebateForecast {
  const { monthlySpend, terms } = input
  const forecastMonths = input.forecastMonths ?? 12

  const sortedKeys = Array.from(monthlySpend.keys()).sort()
  const values = sortedKeys.map((k) => monthlySpend.get(k) ?? 0)

  if (values.length < 3) {
    return {
      history: [],
      forecast: [],
      trend: "stable",
      growthRatePct: 0,
      confidencePct: 0,
    }
  }

  const { slope, intercept, r2 } = linearRegression(values)
  const seasonal = seasonalDecompose(values)
  const meanValue = values.reduce((a, b) => a + b, 0) / values.length

  const growthRatePct = meanValue > 0 ? (slope / meanValue) * 100 * 12 : 0
  const trend: RebateForecast["trend"] =
    growthRatePct > 5
      ? "increasing"
      : growthRatePct < -5
        ? "decreasing"
        : "stable"

  // Pick the first spend-based term with tiers; fall back gracefully.
  const spendTerm =
    terms.find(
      (t) => SPEND_BASED_TERM_TYPES.has(t.termType) && t.tiers.length > 0,
    ) ??
    terms.find((t) => t.tiers.length > 0) ??
    terms[0]
  const tiers = spendTerm?.tiers ?? []

  const carveOutRate = input.carveOutEffectiveRate ?? 0
  const isCarveOut = carveOutRate > 0

  const ladder = tiers.map((t) => ({
    tierNumber: t.tierNumber,
    thresholdMin: Number(t.spendMin),
    units: toEngineRebateUnits(t.rebateValue, t.rebateType),
  }))

  const projectTier = (
    cumulativeYtd: number,
  ): { achievedTier: number; rate: number; fixedAmount: number } => {
    if (isCarveOut) {
      return { achievedTier: 0, rate: carveOutRate, fixedAmount: 0 }
    }
    const achieved = resolveTier(cumulativeYtd, ladder, "EXCLUSIVE")
    if (!achieved) return { achievedTier: 0, rate: 0, fixedAmount: 0 }
    return {
      achievedTier: achieved.tierNumber,
      rate: achieved.units.rebateValue / 100,
      fixedAmount: achieved.units.fixedRebateAmount ?? 0,
    }
  }

  let fixedBookedYtd = 0
  const buildPoint = (
    key: string,
    spend: number,
    isForecast: boolean,
    cumulative: number,
  ): RebateForecastPoint => {
    const { achievedTier, rate, fixedAmount } = projectTier(cumulative)
    const fixedDelta = Math.max(0, fixedAmount - fixedBookedYtd)
    fixedBookedYtd += fixedDelta
    return {
      period: key,
      spend: roundToCents(spend),
      isForecast,
      cumulativeYtdSpend: roundToCents(cumulative),
      achievedTier,
      achievedRatePct: Math.round(rate * 10000) / 100,
      rebateForPeriod: roundToCents(spend * rate + fixedDelta),
    }
  }

  const history: RebateForecastPoint[] = []
  let cumYtd = 0
  let lastYear = sortedKeys[0]?.slice(0, 4)
  for (let i = 0; i < sortedKeys.length; i++) {
    const key = sortedKeys[i]
    const year = key.slice(0, 4)
    if (year !== lastYear) {
      cumYtd = 0
      fixedBookedYtd = 0
      lastYear = year
    }
    cumYtd += values[i]
    history.push(buildPoint(key, values[i], false, cumYtd))
  }

  const forecast: RebateForecastPoint[] = []
  const lastDate = new Date(sortedKeys[sortedKeys.length - 1] + "-01")
  let fcCumYtd = lastDate.getUTCMonth() === 11 ? 0 : cumYtd
  if (lastDate.getUTCMonth() === 11) fixedBookedYtd = 0
  let fcLastYear = lastDate.getUTCFullYear()
  for (let i = 1; i <= forecastMonths; i++) {
    const idx = values.length + i - 1
    const baseValue = slope * idx + intercept
    const seasonalFactor = seasonal[idx % seasonal.length] ?? 0
    const multiplier = meanValue !== 0 ? 1 + seasonalFactor / meanValue : 1
    const spend = Math.max(0, baseValue * multiplier)

    const fcDate = new Date(lastDate)
    fcDate.setUTCMonth(fcDate.getUTCMonth() + i)
    if (fcDate.getUTCFullYear() !== fcLastYear) {
      fcCumYtd = 0
      fixedBookedYtd = 0
      fcLastYear = fcDate.getUTCFullYear()
    }
    fcCumYtd += spend
    const fcKey = `${fcDate.getUTCFullYear()}-${String(fcDate.getUTCMonth() + 1).padStart(2, "0")}`
    forecast.push(buildPoint(fcKey, spend, true, fcCumYtd))
  }

  return {
    history,
    forecast,
    trend,
    growthRatePct: Math.round(growthRatePct * 10) / 10,
    confidencePct: Math.round(Math.max(0, r2) * 100),
  }
}
