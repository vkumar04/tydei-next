"use server"

import { requireFacility } from "@/lib/actions/auth"
import {
  computeContractMetricsWithFacility,
  type ContractMetricsInput,
  type ContractMetricsResult,
} from "@/lib/contracts/contract-metrics"

export type { ContractMetricsInput, ContractMetricsResult } from "@/lib/contracts/contract-metrics"

export async function computeContractMetrics(
  input: ContractMetricsInput,
): Promise<ContractMetricsResult> {
  const { facility } = await requireFacility()
  return computeContractMetricsWithFacility(input, facility.id)
}
