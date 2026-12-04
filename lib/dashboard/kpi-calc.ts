import { clamp01 } from "@/lib/math/clamp"
import { contractLifecycleBucket } from "@/lib/contracts/lifecycle-status"

export interface DashboardKPIs {
  totalContractValue: number
  totalSpendYTD: number
  onContractSpendYTD: number
  spendProgress: number
  totalRebatesEarnedYTD: number
  totalRebatesCollectedYTD: number
  rebateCollectionRateYTD: number
  rebateCollectionRateLifetime: number
  totalRebatesEarnedLifetime: number
  totalRebatesCollectedLifetime: number
  totalRebatesCollectedOnEarnedLifetime: number
  activeContractsCount: number
  expiringContractsCount: number
  pendingAlerts: number
}

export interface KPIInputContract {
  status: string
  totalValue: number
  expirationDate: Date | null
  effectiveDate?: Date | null
}

export interface KPIInput {
  contracts: KPIInputContract[]
  totalSpendYTD: number
  onContractSpendYTD: number
  rebateAgg: {
    earnedYTD: number
    collectedYTD: number
    collectedOfEarnedYTD: number
    earnedLifetime: number
    collectedLifetime: number
    collectedOfEarnedLifetime: number
  }
  pendingAlerts: number
  referenceDate?: Date
}

export function computeDashboardKPIs(input: KPIInput): DashboardKPIs {
  const {
    contracts,
    totalSpendYTD,
    onContractSpendYTD,
    rebateAgg,
    pendingAlerts,
    referenceDate = new Date(),
  } = input

  let activeContractsCount = 0
  let expiringContractsCount = 0
  let totalContractValue = 0

  for (const c of contracts) {
    const bucket = contractLifecycleBucket(c, referenceDate)
    if (bucket === "active") activeContractsCount += 1
    if (bucket === "expiring") expiringContractsCount += 1

    if (c.status !== "expired") {
      totalContractValue += Number.isFinite(c.totalValue) ? c.totalValue : 0
    }
  }

  const spendProgress =
    totalContractValue > 0
      ? clamp01(totalSpendYTD / totalContractValue)
      : 0

  const rebateCollectionRateYTD =
    rebateAgg.earnedYTD > 0
      ? clamp01(rebateAgg.collectedOfEarnedYTD / rebateAgg.earnedYTD)
      : 0

  const rebateCollectionRateLifetime =
    rebateAgg.earnedLifetime > 0
      ? clamp01(rebateAgg.collectedOfEarnedLifetime / rebateAgg.earnedLifetime)
      : 0

  return {
    totalContractValue,
    totalSpendYTD,
    onContractSpendYTD,
    spendProgress,
    totalRebatesEarnedYTD: rebateAgg.earnedYTD,
    totalRebatesCollectedYTD: rebateAgg.collectedYTD,
    rebateCollectionRateYTD,
    rebateCollectionRateLifetime,
    totalRebatesEarnedLifetime: rebateAgg.earnedLifetime,
    totalRebatesCollectedLifetime: rebateAgg.collectedLifetime,
    totalRebatesCollectedOnEarnedLifetime: rebateAgg.collectedOfEarnedLifetime,
    activeContractsCount,
    expiringContractsCount,
    pendingAlerts,
  }
}
