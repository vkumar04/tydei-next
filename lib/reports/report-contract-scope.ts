import type { Prisma } from "@/lib/generated/prisma/client"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

export const REPORT_CONTRACT_TYPES = [
  "usage",
  "service",
  "tie_in",
  "capital",
  "grouped",
] as const

export type ReportContractType = (typeof REPORT_CONTRACT_TYPES)[number]

export function reportContractWhere(
  facilityId: string,
  contractType?: ReportContractType,
): Prisma.ContractWhereInput {
  return {
    facilityId,
    contractType: contractType ?? { in: [...REPORT_CONTRACT_TYPES] },
    ...engineEligibleContractWhere(),
  }
}
