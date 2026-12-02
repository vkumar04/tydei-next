import { linearRegression } from "@/lib/forecasting/linear-regression"
import {
  calculateSeasonalFactors,
  type SeasonalPoint,
} from "@/lib/forecasting/seasonal-factors"

export interface AnnualSpendForecast {
  point: number
  low: number
  high: number
  r2: number
  growthRatePercent: number
  trend: "increasing" | "decreasing" | "stable"
}

export interface AnnualSpendForecastInput {
  series: readonly SeasonalPoint[]
  useSeasonality?: boolean
  horizonMonths?: number
}

export function forecastAnnualSpend(
  input: AnnualSpendForecastInput,
): AnnualSpendForecast {
  const series = [...input.series].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  )
  if (series.length === 0) {
    return {
      point: 0,
      low: 0,
      high: 0,
      r2: 0,
      growthRatePercent: 0,
      trend: "stable",
    }
  }
  if (series.length === 1) {
    const v = series[0]!.value
    return {
      point: v * (input.horizonMonths ?? 12),
      low: 0,
      high: v * (input.horizonMonths ?? 12) * 2,
      r2: 0,
      growthRatePercent: 0,
      trend: "stable",
    }
  }

  const startDate = new Date(series[0]!.date)
  const xy = series.map((p) => {
    const d = new Date(p.date)
    const monthsDiff =
      (d.getUTCFullYear() - startDate.getUTCFullYear()) * 12 +
      (d.getUTCMonth() - startDate.getUTCMonth())
    return { x: monthsDiff, y: p.value }
  })

  const { slope, intercept, r2 } = linearRegression(xy)
  const lastX = xy[xy.length - 1]!.x

  const useSeasons =
    (input.useSeasonality ?? true) && series.length >= 12
  const seasonalFactors = useSeasons
    ? calculateSeasonalFactors(series)
    : new Map<number, number>()

  const horizon = input.horizonMonths ?? 12
  let point = 0
  let low = 0
  let high = 0
  const lastDate = new Date(series[series.length - 1]!.date)

  for (let i = 1; i <= horizon; i++) {
    const futureDate = new Date(lastDate)
    futureDate.setUTCMonth(futureDate.getUTCMonth() + i)
    const x = lastX + i
    let predicted = slope * x + intercept

    if (useSeasons && seasonalFactors.size > 0) {
      const factor = seasonalFactors.get(futureDate.getUTCMonth()) ?? 1
      predicted *= factor
    }
    predicted = Math.max(0, predicted)

    const uncertainty = Math.sqrt(1 - r2) * predicted * (1 + i * 0.05)
    point += predicted
    low += Math.max(0, predicted - uncertainty * 1.96)
    high += predicted + uncertainty * 1.96
  }

  const avgHistorical =
    series.reduce((s, p) => s + p.value, 0) / series.length
  const growthRatePercent =
    avgHistorical > 0 ? (slope / avgHistorical) * 100 * 12 : 0

  const trend: AnnualSpendForecast["trend"] =
    growthRatePercent > 5
      ? "increasing"
      : growthRatePercent < -5
        ? "decreasing"
        : "stable"

  return {
    point,
    low,
    high,
    r2,
    growthRatePercent,
    trend,
  }
}
