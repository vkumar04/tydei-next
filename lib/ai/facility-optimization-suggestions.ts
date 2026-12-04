import {
  loadFacilityOptimizerProjections,
  rebateOpportunitiesFromProjections,
} from "@/lib/rebate-optimizer/facility-opportunities"
import { openPeriodTermState } from "@/lib/contracts/open-period-projection"
import { opportunityStepKind, tierDipNote } from "@/lib/rebate-optimizer/what-if"

export interface AiOptimizationSuggestion {
  contractId: string
  contractName: string
  vendor: string
  termId: string
  termName: string | null
  periodStart: string | null
  periodEnd: string | null
  currentSpend: number
  currentTier: number
  currentProjectedRebate: number
  targetTier: number
  targetTierThreshold: number
  spendToTargetTier: number
  additionalRebateAtTargetTier: number
  tierDipNote: string | null
}

export interface FacilityAiOptimizationSuggestions {
  basis: string
  suggestions: AiOptimizationSuggestion[]
  couldNotProject: { contractId: string; contractName: string }[]
}

const BASIS =
  "From the rebate optimizer: each in-force contract's open evaluation period, using matched spend so far. The target tier is the first higher tier that adds payable rebate; steps that add no payable rebate are left out. Projections, not earned rebates."

export async function loadFacilityAiOptimizationSuggestions(
  facilityId: string,
  asOf?: Date,
): Promise<FacilityAiOptimizationSuggestions> {
  const loaded = await loadFacilityOptimizerProjections(facilityId, asOf)
  const opportunities = await rebateOpportunitiesFromProjections(facilityId, loaded)
  const byContract = new Map(loaded.contracts.map((c) => [c.contract.id, c]))

  const suggestions = opportunities
    .filter((o) => opportunityStepKind(o) === "payable_step")
    .map((o): AiOptimizationSuggestion => {
      const entry = byContract.get(o.contractId)
      const state = entry ? openPeriodTermState(entry.projection, o.termId) : null
      const term = entry?.contract.terms.find((t) => t.id === o.termId) ?? null
      return {
        contractId: o.contractId,
        contractName: o.contractName,
        vendor: o.vendorName,
        termId: o.termId,
        termName: term?.termName ?? null,
        periodStart: state ? state.periodStart.slice(0, 10) : null,
        periodEnd: state ? state.periodEnd.slice(0, 10) : null,
        currentSpend: o.currentSpend,
        currentTier: o.currentTier,
        currentProjectedRebate: o.currentRebate,
        targetTier: o.nextTier,
        targetTierThreshold: o.nextTierThreshold,
        spendToTargetTier: o.spendGap,
        additionalRebateAtTargetTier: o.projectedAdditionalRebate,
        tierDipNote: o.dip ? tierDipNote(o.dip, o.nextTier, o.nextTierThreshold) : null,
      }
    })

  return {
    basis: BASIS,
    suggestions,
    couldNotProject: loaded.failedContracts.map((c) => ({
      contractId: c.id,
      contractName: c.name,
    })),
  }
}
