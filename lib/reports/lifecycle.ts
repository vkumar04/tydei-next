import {
  countContractLifecycle,
  type ContractLifecycleCounts,
  type StoredContractStatus,
} from "@/lib/contracts/lifecycle-status"

export interface ContractForLifecycle {
  status: StoredContractStatus
  expirationDate: Date | null
  effectiveDate?: Date | null
}

export type LifecycleDistribution = ContractLifecycleCounts

export function computeContractLifecycleDistribution(
  contracts: ContractForLifecycle[],
  referenceDate: Date = new Date(),
): LifecycleDistribution {
  return countContractLifecycle(contracts, referenceDate)
}
