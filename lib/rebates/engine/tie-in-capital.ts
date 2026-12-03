import { buildTieInAmortizationSchedule } from "./amortization"
import { calculateCarveOut } from "./carve-out"
import { calculateMarketShareRebate } from "./market-share-rebate"
import { calculateSpendRebate } from "./spend-rebate"
import { calculateVolumeRebate } from "./volume-rebate"
import type {
  AmortizationEntry,
  EngineOptions,
  PeriodData,
  RebateResult,
  TieInCapitalConfig,
} from "./types"
import { zeroResult } from "./types"

export interface TieInCapitalOptions extends EngineOptions {
  periodNumber?: number
  carriedForwardShortfall?: number
  storedSchedule?: readonly AmortizationEntry[]
}

function evaluateNestedEngine(
  config: TieInCapitalConfig["rebateEngine"],
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  switch (config.type) {
    case "SPEND_REBATE":
      return calculateSpendRebate(config, periodData, options)
    case "VOLUME_REBATE":
      return calculateVolumeRebate(config, periodData, options)
    case "CARVE_OUT":
      return calculateCarveOut(config, periodData, options)
    case "MARKET_SHARE_REBATE":
      return calculateMarketShareRebate(config, periodData, options)
    default: {
      const _never: never = config
      void _never
      return zeroResult("SPEND_REBATE", options?.periodLabel ?? null)
    }
  }
}

export function calculateTieInCapital(
  config: TieInCapitalConfig,
  periodData: PeriodData,
  options?: TieInCapitalOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const periodNumber = options?.periodNumber ?? 1
  const carriedForwardShortfall = options?.carriedForwardShortfall ?? 0

  const financedPrincipal = Math.max(
    0,
    config.capitalCost - (config.downPayment ?? 0),
  )
  const schedule =
    options?.storedSchedule && options.storedSchedule.length > 0
      ? [...options.storedSchedule]
      : buildTieInAmortizationSchedule({
          capitalCost: financedPrincipal,
          interestRate: config.interestRate,
          termMonths: config.termMonths,
          period: config.period,
        })

  if (periodNumber < 1 || periodNumber > schedule.length) {
    const result = zeroResult("TIE_IN_CAPITAL", periodLabel)
    result.warnings.push(
      `Period ${periodNumber} exceeds schedule length ${schedule.length}; returning zero result`,
    )
    return result
  }

  const amortizationEntry: AmortizationEntry = schedule[periodNumber - 1]!

  const subResult = evaluateNestedEngine(config.rebateEngine, periodData, {
    periodLabel,
    verbose: options?.verbose,
  })

  const rebateEarned = subResult.rebateEarned
  const priceReductionValue = subResult.priceReductionValue ?? 0
  const eligibleSpend = subResult.eligibleSpend

  const scheduledDue = amortizationEntry.amortizationDue + carriedForwardShortfall
  const trueUpAdjustment = scheduledDue - rebateEarned

  const warnings: string[] = [...subResult.warnings]
  const errors: string[] = [...subResult.errors]

  if (trueUpAdjustment > 0) {
    const shortfallText = trueUpAdjustment.toFixed(2)
    if (config.shortfallHandling === "BILL_IMMEDIATELY") {
      warnings.push(
        `Period ${periodNumber} shortfall $${shortfallText} — bill facility`,
      )
    } else {
      warnings.push(
        `Period ${periodNumber} shortfall $${shortfallText} carried forward`,
      )
    }
  }

  return {
    type: "TIE_IN_CAPITAL",
    rebateEarned,
    priceReductionValue,
    eligibleSpend,
    tierResult: subResult.tierResult ?? null,
    amortizationEntry,
    trueUpAdjustment,
    warnings,
    errors,
    periodLabel,
  }
}
