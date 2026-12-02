import { calculateCapitated } from "./capitated"
import { calculateCarveOut } from "./carve-out"
import { calculateMarketSharePriceReduction } from "./market-share-price-reduction"
import { calculateMarketShareRebate } from "./market-share-rebate"
import { calculateSpendRebate } from "./spend-rebate"
import { calculateTieInCapital } from "./tie-in-capital"
import { calculateTierPriceReduction } from "./tier-price-reduction"
import { calculateVolumeRebate } from "./volume-rebate"
import type {
  EngineOptions,
  PeriodData,
  RebateConfig,
  RebateResult,
} from "./types"
import { zeroResult } from "./types"

export type {
  EngineOptions,
  PeriodData,
  RebateConfig,
  RebateResult,
} from "./types"

export function calculateRebate(
  config: RebateConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  switch (config.type) {
    case "SPEND_REBATE":
      return calculateSpendRebate(config, periodData, options)
    case "VOLUME_REBATE":
      return calculateVolumeRebate(config, periodData, options)
    case "TIER_PRICE_REDUCTION":
      return calculateTierPriceReduction(config, periodData, options)
    case "MARKET_SHARE_REBATE":
      return calculateMarketShareRebate(config, periodData, options)
    case "MARKET_SHARE_PRICE_REDUCTION":
      return calculateMarketSharePriceReduction(config, periodData, options)
    case "CAPITATED":
      return calculateCapitated(config, periodData, options)
    case "CARVE_OUT":
      return calculateCarveOut(config, periodData, options)
    case "TIE_IN_CAPITAL":
      return calculateTieInCapital(config, periodData, options)
    default: {
      const _never: never = config
      void _never
      return zeroResult("SPEND_REBATE", options?.periodLabel ?? null)
    }
  }
}
