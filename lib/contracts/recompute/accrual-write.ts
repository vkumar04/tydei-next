import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"

export interface AccrualWrite {
  wipe: Prisma.RebateWhereInput | null
  rows: Prisma.RebateCreateManyInput[]
  sumEarned: number
}

export type AccrualTx = Prisma.TransactionClient

export const ACCRUAL_TX_TIMEOUT_MS = 30_000

export function noAccrualWrite(): AccrualWrite {
  return { wipe: null, rows: [], sumEarned: 0 }
}

export async function withContractAccrualLock<T>(
  contractId: string,
  fn: (tx: AccrualTx) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${contractId}))`
      return fn(tx)
    },
    { timeout: ACCRUAL_TX_TIMEOUT_MS },
  )
}

export async function applyAccrualWrites(
  tx: AccrualTx,
  writes: readonly AccrualWrite[],
): Promise<number> {
  for (const w of writes) {
    if (w.wipe) await tx.rebate.deleteMany({ where: w.wipe })
  }
  const rows = writes.flatMap((w) => w.rows)
  if (rows.length === 0) return 0
  const created = await tx.rebate.createMany({ data: rows })
  return created.count
}

export async function persistTermAccrualWrite(
  contractId: string,
  write: AccrualWrite,
): Promise<{ inserted: number; sumEarned: number }> {
  if (write.wipe === null && write.rows.length === 0) {
    return { inserted: 0, sumEarned: write.sumEarned }
  }
  await withContractAccrualLock(contractId, (tx) =>
    applyAccrualWrites(tx, [write]),
  )
  return { inserted: write.rows.length, sumEarned: write.sumEarned }
}
