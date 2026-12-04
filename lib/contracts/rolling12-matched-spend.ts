import { prisma } from "@/lib/db"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { contractTaggedSpendWhere } from "@/lib/contracts/accrual-spend-filter"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import type { Prisma } from "@/lib/generated/prisma/client"

export function rolling12MatchedSpendWhere(
  contractId: string,
  facilityIds: readonly string[],
  asOf: Date = new Date(),
): Prisma.COGRecordWhereInput {
  const { start, end } = getTrailing12MonthWindow(asOf)
  return {
    ...contractTaggedSpendWhere(contractId),
    ...cogFacilityWhere(facilityIds),
    transactionDate: { gte: start, lte: end },
  }
}

export async function loadRolling12MatchedSpend(
  contractId: string,
  facilityIds: readonly string[],
  asOf: Date = new Date(),
): Promise<number> {
  if (facilityIds.length === 0) return 0
  const agg = await prisma.cOGRecord.aggregate({
    where: rolling12MatchedSpendWhere(contractId, facilityIds, asOf),
    _sum: { extendedPrice: true },
  })
  return Number(agg._sum.extendedPrice ?? 0)
}
