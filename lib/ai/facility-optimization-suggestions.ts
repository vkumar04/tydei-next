import {
  loadFacilityOptimizerProjections,
  rebateOpportunitiesFromProjections,
  type RebateOpportunity,
} from "@/lib/rebate-optimizer/facility-opportunities"
import { openPeriodTermState } from "@/lib/contracts/open-period-projection"
import { opportunityStepKind, tierDipNote } from "@/lib/rebate-optimizer/what-if"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"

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

export type AiTierMetricUnit = "percent" | "units" | "dollars"

export interface AiOtherTieredTerm {
  contractId: string
  contractName: string
  vendor: string
  termId: string
  termName: string | null
  termType: string
  unit: AiTierMetricUnit
  targetTier: number
  targetTierThreshold: number
}

export interface FacilityAiOptimizationSuggestions {
  basis: string
  suggestions: AiOptimizationSuggestion[]
  otherTieredTerms: AiOtherTieredTerm[]
  otherTieredTermsNote: string
  couldNotProject: { contractId: string; contractName: string }[]
}

const BASIS =
  "From the rebate optimizer: each in-force contract term with a dollar spend tier ladder, in its open evaluation period, using spend in the term's scope so far. The target tier is the first higher tier that adds payable rebate; steps that add no payable rebate are left out. Projections, not earned rebates."

const OTHER_TERMS_NOTE =
  "Tiered terms that are not a dollar spend rebate ladder, such as market share (percent), compliance (percent) or unit-volume terms. Each threshold is in the term's unit; no gap or rebate is projected for them here. See the Rebate Optimizer for detail."

const PERCENT_TERM_TYPES = new Set(["market_share", "compliance_rebate"])
const UNIT_TERM_TYPES = new Set([
  "volume_rebate",
  "rebate_per_use",
  "capitated_pricing_rebate",
  "po_rebate",
  "payment_rebate",
])

function tierMetricUnit(termType: string): AiTierMetricUnit {
  if (PERCENT_TERM_TYPES.has(termType)) return "percent"
  if (UNIT_TERM_TYPES.has(termType)) return "units"
  return "dollars"
}

export async function loadFacilityAiOptimizationSuggestions(
  facilityId: string,
  asOf?: Date,
): Promise<FacilityAiOptimizationSuggestions> {
  const loaded = await loadFacilityOptimizerProjections(facilityId, asOf)
  const opportunities = await rebateOpportunitiesFromProjections(facilityId, loaded)
  const byContract = new Map(loaded.contracts.map((c) => [c.contract.id, c]))
  const termOf = (o: RebateOpportunity) =>
    byContract.get(o.contractId)?.contract.terms.find((t) => t.id === o.termId) ?? null

  const suggestions: AiOptimizationSuggestion[] = []
  const otherTieredTerms: AiOtherTieredTerm[] = []
  for (const o of opportunities) {
    if (opportunityStepKind(o) !== "payable_step") continue
    const term = termOf(o)
    if (!term) continue
    if (!hasSpendDollarTierLadder(term)) {
      otherTieredTerms.push({
        contractId: o.contractId,
        contractName: o.contractName,
        vendor: o.vendorName,
        termId: o.termId,
        termName: term.termName,
        termType: term.termType,
        unit: tierMetricUnit(term.termType),
        targetTier: o.nextTier,
        targetTierThreshold: o.nextTierThreshold,
      })
      continue
    }
    const entry = byContract.get(o.contractId)
    const state = entry ? openPeriodTermState(entry.projection, o.termId) : null
    suggestions.push({
      contractId: o.contractId,
      contractName: o.contractName,
      vendor: o.vendorName,
      termId: o.termId,
      termName: term.termName,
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
    })
  }

  return {
    basis: BASIS,
    suggestions,
    otherTieredTerms,
    otherTieredTermsNote: OTHER_TERMS_NOTE,
    couldNotProject: loaded.failedContracts.map((c) => ({
      contractId: c.id,
      contractName: c.name,
    })),
  }
}
