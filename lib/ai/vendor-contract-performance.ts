import { prisma } from "@/lib/db"
import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { effectiveContractStatus, isContractInForce } from "@/lib/contracts/lifecycle-status"
import {
  sumEarnedRebatesLifetime,
  sumEarnedRebatesYTD,
} from "@/lib/contracts/rebate-earned-filter"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import { openPeriodTierProgress } from "@/lib/contracts/open-period-tier-progress"
import { tierDipNote } from "@/lib/rebate-optimizer/what-if"

export interface VendorAiOpenPeriod {
  termId: string
  termName: string | null
  periodStart: string
  periodEnd: string
  currentSpend: number
  currentTier: number
  currentProjectedRebate: number
  nextTierNumber: number | null
  nextTierThreshold: number | null
  spendToNextTier: number | null
  additionalRebateAtNextTier: number | null
  noPayableStepReason: string | null
  tierDipNote: string | null
  monthsToNextTier: number | null
  reachableThisPeriod: boolean | null
  reachJudgeable: boolean
}

export interface VendorAiContractPerformance {
  contractId: string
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
  openPeriod: VendorAiOpenPeriod | null
}

const PROJECTION_LABEL =
  "Projected rebate for the open evaluation period, from contract-tagged purchases so far and paced on today's date; not earned until the period closes. These are the figures on the contract's Calculations tab."

export async function loadVendorAiContractPerformance(
  contractId: string,
  vendorId: string,
  divisionIds: string[] | undefined,
  asOf: Date = new Date(),
): Promise<VendorAiContractPerformance | null> {
  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendorId, divisionIds),
    include: {
      vendor: { select: { id: true, name: true } },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        orderBy: { effectiveStart: "asc" },
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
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

  const projection = isContractInForce(contract, asOf)
    ? await loadContractOpenPeriodProjection(contract, null, asOf, "contract")
    : null
  const progress = projection ? openPeriodTierProgress(contract, projection, asOf, asOf) : null
  const hasNext = progress?.nextTierNumber != null && progress.stepKind === "payable_step"

  return {
    contractId: contract.id,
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
    openPeriod: progress
      ? {
          termId: progress.termId,
          termName: contract.terms.find((t) => t.id === progress.termId)?.termName ?? null,
          periodStart: progress.periodStart.slice(0, 10),
          periodEnd: progress.periodEnd.slice(0, 10),
          currentSpend: progress.tierSpend,
          currentTier: progress.currentTier,
          currentProjectedRebate: progress.currentPayable,
          nextTierNumber: hasNext ? progress.nextTierNumber : null,
          nextTierThreshold: hasNext ? progress.nextTierThreshold : null,
          spendToNextTier: hasNext ? progress.spendGap : null,
          additionalRebateAtNextTier: hasNext ? progress.additional : null,
          noPayableStepReason: progress.noPayableStepReason,
          tierDipNote:
            progress.dip && progress.nextTierNumber != null && progress.nextTierThreshold != null
              ? tierDipNote(progress.dip, progress.nextTierNumber, progress.nextTierThreshold)
              : null,
          monthsToNextTier: hasNext && progress.reachJudgeable ? progress.monthsToNextTier : null,
          reachableThisPeriod: hasNext && progress.reachJudgeable ? progress.reachableThisPeriod : null,
          reachJudgeable: progress.reachJudgeable,
        }
      : null,
  }
}
