import type { TermType } from "@/lib/generated/prisma/client"
import { paidShare } from "@/lib/contracts/accrual"
import { fixedTierPayout } from "@/lib/rebates/engine/shared/fixed-tier"

export const THRESHOLD_TERM_TYPES: TermType[] = ["compliance_rebate", "market_share"]

export function isThresholdTermType(termType: string | null | undefined): boolean {
  return termType === "compliance_rebate" || termType === "market_share"
}

const LEGACY_PAYOUT_WARNED = new Set<string>()

export function thresholdTierPayout(
  tier: { rebateValue: unknown; rebateType?: string | null },
  contractId: string,
  source: string,
): number {
  const raw = Number(tier.rebateValue ?? 0)
  if (tier.rebateType === "percent_of_spend") {
    const key = `${source}:${contractId}`
    if (!LEGACY_PAYOUT_WARNED.has(key)) {
      console.warn(
        `[${source}] contract ${contractId}: tier.rebateType=percent_of_spend on a threshold term — interpreting tier.rebateValue (${raw}) as percent-points × 100 for legacy compatibility. Backfill to fixed_rebate when possible.`,
      )
      LEGACY_PAYOUT_WARNED.add(key)
    }
    return raw * 100
  }
  return raw
}

export interface ThresholdPeriodBasis {
  qualifyingSpend: number
  paidSpend: number
  quantity: number
  coverage: number
  growthBaselinePerPeriod: number
}

export function thresholdPaidSpendBase(basis: ThresholdPeriodBasis): number {
  return (
    Math.max(0, basis.qualifyingSpend - basis.growthBaselinePerPeriod * basis.coverage) *
    paidShare(basis.qualifyingSpend, basis.paidSpend)
  )
}

export function isPerUnitThresholdTier(tier: { rebateType?: string | null }): boolean {
  return tier.rebateType === "fixed_rebate_per_unit" || tier.rebateType === "per_procedure_rebate"
}

export function marketShareTierPeriodPayment(
  tier: { rebateValue: unknown; rebateType?: string | null },
  basis: ThresholdPeriodBasis,
  contractId: string,
  source: string,
): number {
  if (tier.rebateType === "percent_of_spend") {
    return thresholdPaidSpendBase(basis) * Number(tier.rebateValue ?? 0)
  }
  if (isPerUnitThresholdTier(tier)) {
    return basis.quantity * Number(tier.rebateValue ?? 0)
  }
  return fixedTierPayout(thresholdTierPayout(tier, contractId, source), basis.qualifyingSpend)
}
