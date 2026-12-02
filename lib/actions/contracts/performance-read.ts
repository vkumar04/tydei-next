"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import {
  calculateRebateUtilization,
  calculateRenewalRisk,
  type RebateUtilizationResult,
  type RenewalRiskResult,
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

export async function getContractPerformance(contractId: string): Promise<{
  utilization:
    | (RebateUtilizationResult & {
        rebateMethod: "cumulative" | "marginal"
        tierCount: number
      })
    | null
  renewalRisk: RenewalRiskResult | null
}> {
  try {
    const { facility } = await requireFacility()
    const contract = await prisma.contract.findFirst({
      where: {
        id: contractId,
        OR: [
          { facilityId: facility.id },
          { contractFacilities: { some: { facilityId: facility.id } } },
        ],
      },
      include: {
        contractFacilities: { select: { facilityId: true } },
        terms: {
          include: { tiers: { orderBy: { tierNumber: "asc" } } },
          orderBy: { createdAt: "asc" },
        },
      },
    })
    if (!contract) return { utilization: null, renewalRisk: null }
    const today = new Date()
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

    const spendFacilityIds = contractAccrualFacilityIds(contract, facility.id)
    const spendAgg = effectiveTerm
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
    const actualSpend = Number(spendAgg?._sum.extendedPrice ?? 0)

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
      tiers.length > 0 && actualSpend > 0
        ? calculateRebateUtilization(actualSpend, tiers, firstTermMethod)
        : null
    const utilization = utilizationBase
      ? {
          ...utilizationBase,
          rebateMethod: firstTermMethod,
          tierCount: tiers.length,
        }
      : null

    const renewalRisk: RenewalRiskResult | null = contract.expirationDate
      ? calculateRenewalRisk({
          daysRemaining: Math.max(
            0,
            Math.ceil(
              (contract.expirationDate.getTime() - Date.now()) /
                (1000 * 60 * 60 * 24),
            ),
          ),
          compliancePct: Number(contract.complianceRate ?? 100),
          avgPriceVariancePct: 0,
          avgResponseTimeHours: 0,
          rebateUtilizationPct: utilization?.utilizationPct ?? 100,
          openIssues: 0,
        })
      : null

    return serialize({ utilization, renewalRisk })
  } catch (err) {
    console.error("[getContractPerformance]", err, { contractId })
    throw err
  }
}
