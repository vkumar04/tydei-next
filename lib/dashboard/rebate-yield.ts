import type { FacilityRebateYield } from "@/lib/dashboard/rebate-yield-display"

export function facilityRebateYield(
  rebatesEarnedYTD: number,
  onContractSpendYTD: number,
): FacilityRebateYield {
  return {
    rebateEarned: rebatesEarnedYTD,
    periodSpend: onContractSpendYTD,
    ratePct: onContractSpendYTD > 0 ? (rebatesEarnedYTD / onContractSpendYTD) * 100 : null,
  }
}
