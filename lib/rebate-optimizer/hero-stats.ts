import { optimizerContractProjectionTotal } from "@/lib/rebate-optimizer/projection-total"
import { opportunityStepKind } from "@/lib/rebate-optimizer/what-if"

type HeroStatsInput = Parameters<typeof opportunityStepKind>[0] & {
  contractId: string
  contractProjected: number | null
  projectedAdditionalRebate: number
  percentToNextTier: number
}

export function optimizerHeroStats(opportunities: readonly HeroStatsInput[]) {
  return {
    totalProjected: optimizerContractProjectionTotal(opportunities),
    totalPotential: opportunities.reduce((sum, o) => sum + o.projectedAdditionalRebate, 0),
    highUrgency: opportunities.filter(
      (o) => o.percentToNextTier >= 70 && opportunityStepKind(o) === "payable_step",
    ).length,
    contractCount: opportunities.length,
  }
}

export function optimizerVendorScopeLabel(vendorFilter: string): string {
  return vendorFilter === "all" ? "All vendors" : vendorFilter
}
