import { prisma } from "@/lib/db"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { effectiveContractStatus, isContractInForce } from "@/lib/contracts/lifecycle-status"
import {
  sumEarnedRebatesLifetime,
  sumEarnedRebatesYTD,
} from "@/lib/contracts/rebate-earned-filter"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import {
  loadContractOpenPeriodProjection,
  openPeriodStepForTerm,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import {
  noPayableStepReasonForShare,
  opportunityStepKind,
} from "@/lib/rebate-optimizer/what-if"

export interface FacilityAiOpenPeriodTerm {
  termId: string
  termName: string
  periodStart: string
  periodEnd: string
  qualifyingSpend: number
  tierSpend: number
  currentTier: number
  projectedRebate: number
  nextTierNumber: number | null
  nextTierSpendMin: number | null
  spendToNextTier: number | null
  additionalRebateAtNextTier: number | null
  noPayableStepReason: string | null
}

export interface FacilityAiContractPerformance {
  name: string
  vendor: string
  status: string
  type: string
  effectiveDate: string
  expirationDate: string
  termsCount: number
  rebateEarned: number
  rebateEarnedYTD: number
  rebateCollected: number
  rebateOutstanding: number
  projectedOpenPeriodRebate: number | null
  projectionLabel: string
  openPeriods: FacilityAiOpenPeriodTerm[]
}

const PROJECTION_LABEL =
  "Projected rebate for the open evaluation period, from spend in the contract's scope so far; not earned until the period closes."

export async function loadFacilityAiContractPerformance(
  contractId: string,
  facilityId: string,
  asOf: Date = new Date(),
): Promise<FacilityAiContractPerformance | null> {
  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facilityId),
    include: {
      vendor: { select: { name: true } },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      rebates: {
        select: {
          rebateEarned: true,
          rebateCollected: true,
          payPeriodEnd: true,
          collectionDate: true,
        },
      },
    },
  })
  if (!contract) return null

  const inForce = isContractInForce(contract, asOf)
  const projection = inForce
    ? await loadContractOpenPeriodProjection(contract, facilityId, asOf, "accrual")
    : null

  const openPeriods: FacilityAiOpenPeriodTerm[] = []
  for (const term of projection ? contract.terms : []) {
    const state = projection ? openPeriodTermState(projection, term.id) : null
    if (!state) continue
    const step = hasSpendDollarTierLadder(term) ? openPeriodStepForTerm(term, state) : null
    const kind = step
      ? opportunityStepKind({ spendGap: step.spendGap, projectedAdditionalRebate: step.additional })
      : null
    const next = kind === "payable_step" ? step : null
    openPeriods.push({
      termId: term.id,
      termName: term.termName,
      periodStart: state.periodStart.slice(0, 10),
      periodEnd: state.periodEnd.slice(0, 10),
      qualifyingSpend: state.qualifyingSpend,
      tierSpend: state.tierSpend,
      currentTier: state.tierAchieved,
      projectedRebate: state.projected,
      nextTierNumber: next?.nextTier?.tierNumber ?? null,
      nextTierSpendMin: next?.nextTier ? Number(next.nextTier.spendMin) : null,
      spendToNextTier: next?.nextTier ? next.spendGap : null,
      additionalRebateAtNextTier: next?.nextTier ? next.additional : null,
      noPayableStepReason:
        kind === "no_payable_step" ? noPayableStepReasonForShare(state.share) : null,
    })
  }

  return {
    name: contract.name,
    vendor: contract.vendor.name,
    status: effectiveContractStatus(contract, asOf),
    type: contract.contractType,
    effectiveDate: contract.effectiveDate.toISOString().slice(0, 10),
    expirationDate: contract.expirationDate.toISOString().slice(0, 10),
    termsCount: contract.terms.length,
    rebateEarned: sumEarnedRebatesLifetime(contract.rebates, asOf),
    rebateEarnedYTD: sumEarnedRebatesYTD(contract.rebates, asOf),
    rebateCollected: sumCollectedRebates(contract.rebates),
    rebateOutstanding: sumOutstandingRebates(contract.rebates, asOf),
    projectedOpenPeriodRebate: projection?.headline ?? null,
    projectionLabel: PROJECTION_LABEL,
    openPeriods,
  }
}
