"use server"

import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { requireContractScope } from "@/lib/actions/analytics/_scope"
import {
  getRebateForecast,
  type RebateForecast,
} from "@/lib/actions/analytics/rebate-forecast"
import {
  getTieInCompliance,
  type TieInComplianceResult,
} from "@/lib/actions/analytics/tie-in-compliance"

export interface ContractPerformanceBundle {
  contractId: string
  contractType: string
  forecast: RebateForecast
  tieIn: TieInComplianceResult | null
}

export async function getContractPerformanceBundle(
  contractId: string,
): Promise<ContractPerformanceBundle> {
  await requireContractScope(contractId)

  const contractType = await prisma.contract
    .findFirstOrThrow({
      where: { id: contractId },
      select: { contractType: true },
    })
    .then((c) => c.contractType)

  const [forecast, tieIn] = await Promise.all([
    getRebateForecast(contractId),
    contractType === "tie_in"
      ? getTieInCompliance(contractId)
      : Promise.resolve(null),
  ])

  return serialize({
    contractId,
    contractType,
    forecast,
    tieIn,
  })
}
