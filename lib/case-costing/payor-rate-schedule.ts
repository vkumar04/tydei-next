import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { buildCptRateSchedule, type CptRateSchedule } from "./cpt-rate-map"
import { PAYOR_RATE_ELIGIBLE_STATUSES } from "./payor-contract-term"

export const payorRateContractSelect = {
  id: true,
  payorName: true,
  payorType: true,
  cptRates: true,
  effectiveDate: true,
  expirationDate: true,
  status: true,
} satisfies Prisma.PayorContractSelect

export function payorRateEligibleWhere(
  facilityId: string,
): Prisma.PayorContractWhereInput {
  return {
    facilityId,
    status: { in: [...PAYOR_RATE_ELIGIBLE_STATUSES] },
  }
}

export function payorRateEligibleContractWhere(
  facilityId: string,
  payorContractId: string,
): Prisma.PayorContractWhereInput {
  return { ...payorRateEligibleWhere(facilityId), id: payorContractId }
}

export async function loadPayorRateSchedule(
  facilityId: string,
): Promise<CptRateSchedule> {
  const contracts = await prisma.payorContract.findMany({
    where: payorRateEligibleWhere(facilityId),
    select: payorRateContractSelect,
  })
  return buildCptRateSchedule(contracts)
}

export async function loadPayorContractRateSchedule(
  facilityId: string,
  payorContractId: string,
) {
  const [contract, facilityContracts] = await Promise.all([
    prisma.payorContract.findFirst({
      where: payorRateEligibleContractWhere(facilityId, payorContractId),
      select: { ...payorRateContractSelect, contractNumber: true },
    }),
    prisma.payorContract.findMany({
      where: payorRateEligibleWhere(facilityId),
      select: { id: true, payorName: true, payorType: true },
    }),
  ])
  if (!contract) return null
  return {
    contract,
    schedule: buildCptRateSchedule([contract], facilityContracts),
    facilityContracts,
  }
}
