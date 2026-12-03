import { calculateCumulativeRebate } from "@/lib/rebates/engine/shared/cumulative"
import { determineTier } from "@/lib/rebates/engine/shared/determine-tier"
import { calculateMarginalRebate } from "@/lib/rebates/engine/shared/marginal"
import { sortTiersAscending } from "@/lib/rebates/engine/shared/sort-tiers"
import { payableTierRebate } from "@/lib/contracts/accrual"
import { pickPayableTierTarget } from "@/lib/contracts/open-period-payable"
import type { OpportunityWhatIf, TierDipNote } from "@/lib/rebate-optimizer/what-if"
import type {
  RebateTier,
  TierBoundaryRule,
  TierMethod,
} from "@/lib/rebates/engine/types"

export type RebateTermKind = "SPEND_REBATE" | "CARVE_OUT" | "PO_REBATE"

export interface RebateOpportunityTerm {
  termId: string
  kind: RebateTermKind
  method: TierMethod
  boundaryRule: TierBoundaryRule
  tiers: RebateTier[]
  paidShare?: number
}

export interface RebateOpportunityContract {
  contractId: string
  contractName: string
  vendorId: string
  vendorName: string
  endDate: Date | null
  terms: RebateOpportunityTerm[]
  spendTermId?: string | null
}

export type VendorSpendMap = ReadonlyMap<string, number>

export type UrgencyLevel = "HIGH" | "MEDIUM" | "LOW"

export type DropReason =
  | "NO_REBATE_TERMS"
  | "ONLY_CARVE_OUT_OR_PO_REBATE"
  | "TIER_AT_MAX"
  | "ZERO_SPEND"
  | "NO_TIERS"
  | "NO_OPEN_PERIOD"
  | "NO_ADDITIONAL_REBATE"
  | "PROJECTION_FAILED"

export interface DroppedContract {
  contractId: string
  contractName: string
  vendorName: string
  reason: DropReason
}

export interface TierGap {
  currentTier: RebateTier | null
  nextTier: RebateTier | null
  spendNeeded: number
}

export interface RebateOpportunity {
  contractId: string
  contractName: string
  vendorId: string
  vendorName: string
  termId: string
  currentSpend: number
  currentTierNumber: number | null
  currentRebateRate: number
  nextTierNumber: number
  nextRebateRate: number
  nextTierThreshold: number
  spendNeeded: number
  currentRebate: number
  projectedRebate: number
  additionalRebate: number
  roi: number
  daysRemaining: number | null
  urgency: UrgencyLevel
  whatIf: OpportunityWhatIf
  dip: TierDipNote | null
}

export interface RebateOptimizerEngineOutput {
  opportunities: RebateOpportunity[]
  droppedContracts: DroppedContract[]
}

export function classifyUrgency(
  spendNeeded: number,
  daysRemaining: number | null,
): UrgencyLevel {
  const clampedDays =
    daysRemaining === null ? null : Math.max(0, daysRemaining)

  if (spendNeeded < 100_000) return "HIGH"
  if (clampedDays !== null && clampedDays < 60) return "HIGH"
  if (spendNeeded < 250_000) return "MEDIUM"
  return "LOW"
}

export function computeROI(
  additionalRebate: number,
  spendNeeded: number,
): number {
  if (!Number.isFinite(spendNeeded) || spendNeeded <= 0) return 0
  if (!Number.isFinite(additionalRebate)) return 0
  return (additionalRebate / spendNeeded) * 100
}

export function computeTierGap(
  currentSpend: number,
  tiers: RebateTier[],
  boundaryRule: TierBoundaryRule,
): TierGap {
  if (tiers.length === 0) {
    return { currentTier: null, nextTier: null, spendNeeded: Infinity }
  }

  const sorted = sortTiersAscending(tiers)
  const currentTier = determineTier(currentSpend, sorted, boundaryRule)

  const anchorMin = currentTier?.thresholdMin ?? -Infinity
  const nextTier =
    sorted.find((t) => t.thresholdMin > anchorMin) ?? null

  if (nextTier === null) {
    return { currentTier, nextTier: null, spendNeeded: Infinity }
  }

  const rawGap = nextTier.thresholdMin - currentSpend
  const spendNeeded = Math.max(0, rawGap)

  return { currentTier, nextTier, spendNeeded }
}

export function laterTierGaps(
  currentSpend: number,
  tiers: RebateTier[],
  boundaryRule: TierBoundaryRule,
): TierGap[] {
  const first = computeTierGap(currentSpend, tiers, boundaryRule)
  if (first.nextTier === null) return []
  const nextMin = first.nextTier.thresholdMin
  return sortTiersAscending(tiers)
    .filter((t) => t.thresholdMin >= nextMin)
    .map((t) => ({
      currentTier: first.currentTier,
      nextTier: t,
      spendNeeded: Math.max(0, t.thresholdMin - currentSpend),
    }))
}

export function computeRebateUplift(
  currentSpend: number,
  spendNeeded: number,
  tiers: RebateTier[],
  method: TierMethod,
  boundaryRule: TierBoundaryRule,
): { currentRebate: number; projectedRebate: number; additionalRebate: number } {
  const newTotal = currentSpend + Math.max(0, spendNeeded)

  if (method === "MARGINAL") {
    const now = calculateMarginalRebate(currentSpend, tiers, boundaryRule)
    const next = calculateMarginalRebate(newTotal, tiers, boundaryRule)
    return {
      currentRebate: now.totalRebate,
      projectedRebate: next.totalRebate,
      additionalRebate: Math.max(0, next.totalRebate - now.totalRebate),
    }
  }

  const now = calculateCumulativeRebate(currentSpend, tiers, boundaryRule)
  const next = calculateCumulativeRebate(newTotal, tiers, boundaryRule)
  return {
    currentRebate: now.rebate,
    projectedRebate: next.rebate,
    additionalRebate: Math.max(0, next.rebate - now.rebate),
  }
}

function applyPaidShare(
  term: RebateOpportunityTerm,
  gross: { currentRebate: number; projectedRebate: number; additionalRebate: number },
  at: {
    currentSpend: number
    projectedSpend: number
    currentTierNumber: number
    projectedTierNumber: number
  },
): { currentRebate: number; projectedRebate: number; additionalRebate: number } {
  const share = term.paidShare ?? 1
  if (share >= 1) return gross
  const tiers = term.tiers.map((t) => ({
    tierNumber: t.tierNumber,
    spendMin: t.thresholdMin,
    rebateValue: t.rebateValue,
    fixedRebateAmount: t.fixedRebateAmount ?? null,
  }))
  const method = term.method === "MARGINAL" ? "marginal" : "cumulative"
  const currentRebate = payableTierRebate({
    earned: gross.currentRebate,
    tiers,
    method,
    tierSpend: at.currentSpend,
    tierAchieved: at.currentTierNumber,
    share,
  })
  const projectedRebate = payableTierRebate({
    earned: gross.projectedRebate,
    tiers,
    method,
    tierSpend: at.projectedSpend,
    tierAchieved: at.projectedTierNumber,
    share,
  })
  return {
    currentRebate,
    projectedRebate,
    additionalRebate: Math.max(0, projectedRebate - currentRebate),
  }
}

export function termWhatIf(term: RebateOpportunityTerm): OpportunityWhatIf {
  return {
    tiers: term.tiers.map((t) => ({
      tierNumber: t.tierNumber,
      spendMin: t.thresholdMin,
      rebateValue: t.rebateValue,
      fixedRebateAmount: t.fixedRebateAmount ?? null,
    })),
    method: term.method === "MARGINAL" ? "marginal" : "cumulative",
    share: Math.min(1, Math.max(0, term.paidShare ?? 1)),
  }
}

function daysBetween(from: Date, to: Date | null): number | null {
  if (to === null) return null
  const ms = to.getTime() - from.getTime()
  return Math.floor(ms / (1000 * 60 * 60 * 24))
}

export interface BuildRebateOpportunitiesOptions {
  now?: Date
}

export function buildRebateOpportunities(
  contracts: readonly RebateOpportunityContract[],
  vendorSpendMap: VendorSpendMap,
  options: BuildRebateOpportunitiesOptions = {},
): RebateOptimizerEngineOutput {
  const now = options.now ?? new Date()
  const opportunities: RebateOpportunity[] = []
  const droppedContracts: DroppedContract[] = []

  for (const contract of contracts) {
    if (contract.terms.length === 0) {
      droppedContracts.push({
        contractId: contract.contractId,
        contractName: contract.contractName,
        vendorName: contract.vendorName,
        reason: "NO_REBATE_TERMS",
      })
      continue
    }

    const firstSpendTerm = contract.terms.find((t) => t.kind === "SPEND_REBATE")
    if (firstSpendTerm && contract.spendTermId === null) {
      droppedContracts.push({
        contractId: contract.contractId,
        contractName: contract.contractName,
        vendorName: contract.vendorName,
        reason: "NO_OPEN_PERIOD",
      })
      continue
    }
    const spendTerm = contract.spendTermId
      ? (contract.terms.find(
          (t) => t.termId === contract.spendTermId && t.kind === "SPEND_REBATE",
        ) ?? firstSpendTerm)
      : firstSpendTerm
    if (!spendTerm) {
      droppedContracts.push({
        contractId: contract.contractId,
        contractName: contract.contractName,
        vendorName: contract.vendorName,
        reason: "ONLY_CARVE_OUT_OR_PO_REBATE",
      })
      continue
    }

    if (spendTerm.tiers.length === 0) {
      droppedContracts.push({
        contractId: contract.contractId,
        contractName: contract.contractName,
        vendorName: contract.vendorName,
        reason: "NO_TIERS",
      })
      continue
    }

    const mappedSpend =
      vendorSpendMap.get(`contract:${contract.contractId}`) ??
      vendorSpendMap.get(contract.vendorId)
    const currentSpend = mappedSpend ?? 0
    if (mappedSpend === undefined || !(currentSpend >= 0)) {
      droppedContracts.push({
        contractId: contract.contractId,
        contractName: contract.contractName,
        vendorName: contract.vendorName,
        reason: "ZERO_SPEND",
      })
      continue
    }

    const gaps = laterTierGaps(currentSpend, spendTerm.tiers, spendTerm.boundaryRule)
    if (gaps.length === 0) {
      droppedContracts.push({
        contractId: contract.contractId,
        contractName: contract.contractName,
        vendorName: contract.vendorName,
        reason: "TIER_AT_MAX",
      })
      continue
    }

    const candidates = gaps.flatMap((gap) => {
      if (gap.nextTier === null) return []
      const gross = computeRebateUplift(
        currentSpend,
        gap.spendNeeded,
        spendTerm.tiers,
        spendTerm.method,
        spendTerm.boundaryRule,
      )
      const uplift = applyPaidShare(spendTerm, gross, {
        currentSpend,
        projectedSpend: currentSpend + gap.spendNeeded,
        currentTierNumber: gap.currentTier?.tierNumber ?? 0,
        projectedTierNumber: gap.nextTier.tierNumber,
      })
      return [
        {
          tier: { gap, nextTier: gap.nextTier, uplift },
          threshold: gap.nextTier.thresholdMin,
          payable: uplift.projectedRebate,
        },
      ]
    })
    const picked = pickPayableTierTarget(
      candidates,
      candidates[0]?.tier.uplift.currentRebate ?? 0,
    )
    const target = picked.payableStep ? picked.target?.tier : undefined

    if (!target) {
      droppedContracts.push({
        contractId: contract.contractId,
        contractName: contract.contractName,
        vendorName: contract.vendorName,
        reason: "NO_ADDITIONAL_REBATE",
      })
      continue
    }

    const { gap, uplift } = target
    const daysRemaining = daysBetween(now, contract.endDate)

    opportunities.push({
      contractId: contract.contractId,
      contractName: contract.contractName,
      vendorId: contract.vendorId,
      vendorName: contract.vendorName,
      termId: spendTerm.termId,
      currentSpend,
      currentTierNumber: gap.currentTier?.tierNumber ?? null,
      currentRebateRate: gap.currentTier?.rebateValue ?? 0,
      nextTierNumber: target.nextTier.tierNumber,
      nextRebateRate: target.nextTier.rebateValue,
      nextTierThreshold: target.nextTier.thresholdMin,
      spendNeeded: gap.spendNeeded,
      currentRebate: uplift.currentRebate,
      projectedRebate: uplift.projectedRebate,
      additionalRebate: uplift.additionalRebate,
      roi: computeROI(uplift.additionalRebate, gap.spendNeeded),
      daysRemaining,
      urgency: classifyUrgency(gap.spendNeeded, daysRemaining),
      whatIf: termWhatIf(spendTerm),
      dip: picked.dip
        ? {
            tierNumber: picked.dip.tier.nextTier.tierNumber,
            threshold: picked.dip.threshold,
            bandEnd: picked.dip.bandEnd,
            payable: picked.dip.payable,
            shortfall: picked.dip.shortfall,
          }
        : null,
    })
  }

  opportunities.sort((a, b) => {
    if (b.roi !== a.roi) return b.roi - a.roi
    if (b.additionalRebate !== a.additionalRebate) {
      return b.additionalRebate - a.additionalRebate
    }
    return a.contractId.localeCompare(b.contractId)
  })

  return { opportunities, droppedContracts }
}
