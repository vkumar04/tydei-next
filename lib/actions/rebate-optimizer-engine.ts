"use server"

import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { loadFacilityOptimizerContracts } from "@/lib/rebate-optimizer/facility-opportunities"
import {
  loadContractOpenPeriodProjection,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import { toEngineRebateUnits } from "@/lib/rebates/calculate"
import type { RebateType } from "@/lib/generated/prisma/client"
import {
  buildRebateOpportunities,
  type DroppedContract,
  type RebateOpportunity,
  type RebateOpportunityContract,
  type RebateOpportunityTerm,
  type RebateTermKind,
} from "@/lib/rebate-optimizer/engine"
import {
  generateRebateAlerts,
  type ContractForAlert,
  type RebateAlert,
} from "@/lib/rebate-optimizer/alert-generator"
import type {
  RebateTier,
  TierBoundaryRule,
  TierMethod,
} from "@/lib/rebates/engine/types"

export type {
  DroppedContract,
  RebateOpportunity,
} from "@/lib/rebate-optimizer/engine"
export type { RebateAlert } from "@/lib/rebate-optimizer/alert-generator"

export interface RebateOptimizerActionResult {
  opportunities: RebateOpportunity[]
  droppedContracts: DroppedContract[]
  rankedAlerts: RebateAlert[]
}

function mapTermKind(termType: string): RebateTermKind | null {
  if (termType === "spend_rebate") return "SPEND_REBATE"
  if (termType === "po_rebate") return "PO_REBATE"
  if (termType === "carve_out") return "CARVE_OUT"
  return null
}

function mapMethod(rebateMethod: string | null | undefined): TierMethod {
  return rebateMethod === "marginal" ? "MARGINAL" : "CUMULATIVE"
}

function mapBoundaryRule(rule: string | null | undefined): TierBoundaryRule {
  return rule === "inclusive" ? "INCLUSIVE" : "EXCLUSIVE"
}

interface PrismaTier {
  tierNumber: number
  tierName: string | null
  spendMin: unknown
  spendMax: unknown
  rebateValue: { toString(): string }
  rebateType: RebateType
}

function mapTier(row: PrismaTier): RebateTier {
  const max = row.spendMax === null || row.spendMax === undefined
    ? null
    : Number(row.spendMax)
  const units = toEngineRebateUnits(row.rebateValue, row.rebateType)
  return {
    tierNumber: row.tierNumber,
    tierName: row.tierName,
    thresholdMin: Number(row.spendMin),
    thresholdMax: max,
    rebateValue: units.rebateValue,
    fixedRebateAmount: units.fixedRebateAmount,
  }
}

export async function getRebateOpportunities(): Promise<RebateOptimizerActionResult> {
  const { facility } = await requireFacility()

  const contracts = await loadFacilityOptimizerContracts(facility.id, { withTieredTerm: true })

  const spendEntries: Array<[string, number]> = []
  const engineContracts: RebateOpportunityContract[] = []
  for (const c of contracts) {
    const spendTerm = c.terms.find(
      (t) => mapTermKind(t.termType) === "SPEND_REBATE" && t.tiers.length > 0,
    )
    const state = spendTerm
      ? openPeriodTermState(
          await loadContractOpenPeriodProjection(c, facility.id),
          spendTerm.id,
        )
      : null
    spendEntries.push([`contract:${c.id}`, state?.tierSpend ?? 0])
    const terms: RebateOpportunityTerm[] = c.terms
      .map((term): RebateOpportunityTerm | null => {
        const kind = mapTermKind(term.termType)
        if (kind === null) return null
        const isOpenPeriodTerm = term.id === spendTerm?.id
        return {
          termId: term.id,
          kind,
          method: mapMethod(term.rebateMethod),
          boundaryRule: isOpenPeriodTerm ? "EXCLUSIVE" : mapBoundaryRule(term.boundaryRule),
          tiers: term.tiers.map(mapTier),
          paidShare: isOpenPeriodTerm ? (state?.share ?? 1) : 1,
        }
      })
      .filter((t): t is RebateOpportunityTerm => t !== null)
    engineContracts.push({
      contractId: c.id,
      contractName: c.name,
      vendorId: c.vendorId,
      vendorName: c.vendor.name,
      endDate: c.expirationDate,
      terms,
    })
  }

  const { opportunities, droppedContracts } = buildRebateOpportunities(
    engineContracts,
    new Map(spendEntries),
  )

  const alertInputs: ContractForAlert[] = opportunities.map((opp) => {
    const daysUntilExpiration = opp.daysRemaining ?? Number.POSITIVE_INFINITY
    const monthlySpendRate = opp.currentSpend > 0 ? opp.currentSpend / 12 : 0
    return {
      id: opp.contractId,
      name: opp.contractName,
      vendorName: opp.vendorName,
      currentSpend: opp.currentSpend,
      currentTierName:
        opp.currentTierNumber !== null ? `Tier ${opp.currentTierNumber}` : null,
      nextTierName: `Tier ${opp.nextTierNumber}`,
      nextTierThreshold: opp.nextTierThreshold,
      additionalRebateIfReached: opp.additionalRebate,
      daysUntilExpiration,
      monthlySpendRate,
    }
  })
  const rankedAlerts = generateRebateAlerts(alertInputs)

  return serialize({
    opportunities,
    droppedContracts,
    rankedAlerts,
  })
}
