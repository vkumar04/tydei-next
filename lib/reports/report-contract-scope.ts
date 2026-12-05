import type { Prisma } from "@/lib/generated/prisma/client"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"

export const REPORT_CONTRACT_TYPES = [
  "usage",
  "service",
  "tie_in",
  "capital",
  "grouped",
  "pricing_only",
] as const

export type ReportContractType = (typeof REPORT_CONTRACT_TYPES)[number]

export function reportContractWhere(
  facilityId: string,
  contractType: ReportContractType,
): Prisma.ContractWhereInput {
  return {
    facilityId,
    contractType,
    ...engineEligibleContractWhere(),
  }
}

export function reportRebateContractWhere(facilityId: string): Prisma.ContractWhereInput {
  return { AND: [contractsOwnedByFacility(facilityId), engineEligibleContractWhere()] }
}
