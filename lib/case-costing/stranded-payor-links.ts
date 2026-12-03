import type { Prisma } from "@/lib/generated/prisma/client"
import {
  isPayorRateEligibleStatus,
  payorContractTermContains,
  payorDayKey,
  type PayorContractStatusInput,
} from "./payor-contract-term"

export interface StrandedPayorLinks {
  outOfTerm: number
  ineligible: number
}

export function strandedPayorLinks(
  contract: PayorContractStatusInput,
  linkedSurgeryDates: readonly Date[],
): StrandedPayorLinks | null {
  if (linkedSurgeryDates.length === 0) return null
  if (!isPayorRateEligibleStatus(contract.status)) {
    return { outOfTerm: 0, ineligible: linkedSurgeryDates.length }
  }
  const outOfTerm = linkedSurgeryDates.filter(
    (d) => !payorContractTermContains(contract, d),
  ).length
  return outOfTerm > 0 ? { outOfTerm, ineligible: 0 } : null
}

export function payorTermOrStatusChanged(
  before: PayorContractStatusInput,
  after: PayorContractStatusInput,
): boolean {
  return (
    before.status !== after.status ||
    payorDayKey(before.effectiveDate) !== payorDayKey(after.effectiveDate) ||
    payorDayKey(before.expirationDate) !== payorDayKey(after.expirationDate)
  )
}

export async function countStrandedPayorLinks(
  tx: Prisma.TransactionClient,
  contract: PayorContractStatusInput & { id: string; facilityId: string },
): Promise<StrandedPayorLinks | null> {
  const linked = await tx.case.findMany({
    where: {
      payorContractId: contract.id,
      facilityId: contract.facilityId,
      totalReimbursement: { lte: 0 },
    },
    select: { dateOfSurgery: true },
  })
  return strandedPayorLinks(
    contract,
    linked.map((c) => c.dateOfSurgery),
  )
}
