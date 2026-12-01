"use server"

import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import {
  refreshContractMetricsWithFacility,
  type RefreshContractMetricsResult,
} from "@/lib/contracts/refresh-contract-metrics"

export type { RefreshContractMetricsResult } from "@/lib/contracts/refresh-contract-metrics"

export async function refreshContractMetrics(
  contractId: string,
): Promise<RefreshContractMetricsResult> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  return refreshContractMetricsWithFacility(contractId, facility.id)
}
