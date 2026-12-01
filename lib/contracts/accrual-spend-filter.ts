import type { COGMatchStatus, Prisma } from "@/lib/generated/prisma/client"

export const ACCRUAL_SPEND_MATCH_STATUSES: readonly COGMatchStatus[] = [
  "on_contract",
  "price_variance",
] as const

export function accrualSpendWhere(contractId: string): Prisma.COGRecordWhereInput {
  return {
    contractId,
    matchStatus: { in: [...ACCRUAL_SPEND_MATCH_STATUSES] },
  }
}

export function isAccrualSpendRow(
  row: { contractId: string | null; matchStatus: COGMatchStatus | string },
  contractId: string,
): boolean {
  return (
    row.contractId === contractId &&
    (ACCRUAL_SPEND_MATCH_STATUSES as readonly string[]).includes(row.matchStatus)
  )
}
