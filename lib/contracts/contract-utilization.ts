import { prisma } from "@/lib/db"
import {
  calculateRebateUtilization,
  type RebateUtilizationResult,
} from "@/lib/contracts/performance"
import type { TierLike } from "@/lib/rebates/calculate"
import {
  toDisplayRebateValue,
  isPercentRebateType,
} from "@/lib/contracts/rebate-value-normalize"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { termScopedSpendWhere } from "@/lib/contracts/term-scoped-spend-filter"
import { accrualSpendWhere } from "@/lib/contracts/accrual-spend-filter"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import {
  loadContractOpenPeriodProjection,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import {
  usesOpenPeriodUtilization,
  type UtilizationBasis,
} from "@/lib/contracts/term-tier-basis"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"

export type ContractUtilization = RebateUtilizationResult & {
  rebateMethod: "cumulative" | "marginal"
  tierCount: number
  basis: UtilizationBasis
  termId: string
}

export async function computeContractUtilization(
  contract: AccrualContract,
  facilityId: string,
  today: Date,
): Promise<{ utilization: ContractUtilization | null; actualSpend: number }> {
  const spendTerms = contract.terms.filter((t) => hasSpendDollarTierLadder(t))
  const effectiveTerm =
    spendTerms.find(
      (t) =>
        t.tiers.length > 1 &&
        (!t.effectiveStart || t.effectiveStart <= today) &&
        (!t.effectiveEnd || t.effectiveEnd >= today),
    ) ??
    spendTerms.find((t) => t.tiers.length > 1) ??
    spendTerms[0]

  const spendFacilityIds = contractAccrualFacilityIds(contract, facilityId)
  const periodBased = usesOpenPeriodUtilization(effectiveTerm?.evaluationPeriod)
  const openState =
    effectiveTerm && periodBased
      ? openPeriodTermState(
          await loadContractOpenPeriodProjection(contract, facilityId, today),
          effectiveTerm.id,
        )
      : null
  const basis: UtilizationBasis | null = periodBased
    ? openState
      ? {
          kind: "open_period",
          evaluationPeriod: effectiveTerm!.evaluationPeriod,
          periodStart: openState.periodStart,
          periodEnd: openState.periodEnd,
        }
      : null
    : { kind: "trailing_12" }
  const spendAgg = effectiveTerm && !periodBased
    ? await prisma.cOGRecord.aggregate({
        where: {
          ...termScopedSpendWhere({
            facilityId: spendFacilityIds,
            vendorIds: contractVendorIds(contract),
            term: effectiveTerm,
            contract,
            cogCategoryUniverse: await facilityCogCategoryUniverse(spendFacilityIds),
            asOf: today,
          }),
          ...accrualSpendWhere(contract.id),
        },
        _sum: { extendedPrice: true },
      })
    : null
  const actualSpend = openState
    ? openState.tierSpend
    : Number(spendAgg?._sum.extendedPrice ?? 0)

  const firstTerm = effectiveTerm
  const tiers: TierLike[] = (firstTerm?.tiers ?? []).map((t) => {
    const isPercent = isPercentRebateType(t.rebateType)
    const isFixedRebate = t.rebateType === "fixed_rebate"
    return {
      tierNumber: t.tierNumber,
      tierName: t.tierName ?? null,
      spendMin: Number(t.spendMin),
      spendMax: t.spendMax != null ? Number(t.spendMax) : null,
      rebateValue: isPercent
        ? toDisplayRebateValue(t.rebateType, Number(t.rebateValue))
        : 0,
      fixedRebateAmount: isFixedRebate ? Number(t.rebateValue) : null,
    }
  })
  const firstTermMethod = (firstTerm?.rebateMethod ?? "cumulative") as
    | "cumulative"
    | "marginal"
  const utilizationBase =
    tiers.length > 0 && basis && (basis.kind === "open_period" || actualSpend > 0)
      ? calculateRebateUtilization(actualSpend, tiers, firstTermMethod)
      : null
  const utilization: ContractUtilization | null =
    utilizationBase && basis && effectiveTerm
      ? {
          ...utilizationBase,
          rebateMethod: firstTermMethod,
          tierCount: tiers.length,
          basis,
          termId: effectiveTerm.id,
        }
      : null

  return { utilization, actualSpend }
}
