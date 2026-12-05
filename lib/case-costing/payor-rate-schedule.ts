import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  buildCptRateSchedule,
  type CptRateSchedule,
  type ScheduleContract,
} from "./cpt-rate-map"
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

const payorContractIdentitySelect = {
  id: true,
  payorName: true,
  payorType: true,
} satisfies Prisma.PayorContractSelect

export async function loadPayorContractIdentities(
  facilityId: string,
): Promise<ScheduleContract[]> {
  return prisma.payorContract.findMany({
    where: payorRateEligibleWhere(facilityId),
    select: payorContractIdentitySelect,
  })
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

export async function loadPayorRateScheduleWithContracts(facilityId: string) {
  const contracts = await prisma.payorContract.findMany({
    where: payorRateEligibleWhere(facilityId),
    select: { ...payorRateContractSelect, contractNumber: true },
    orderBy: [{ payorName: "asc" }, { effectiveDate: "desc" }],
  })
  return { schedule: buildCptRateSchedule(contracts), contracts }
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
    loadPayorContractIdentities(facilityId),
  ])
  if (!contract) return null
  return {
    contract,
    schedule: buildCptRateSchedule([contract], facilityContracts),
    facilityContracts,
  }
}
