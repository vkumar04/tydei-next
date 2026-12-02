import type { Prisma } from "@/lib/generated/prisma/client"
import { AUTO_ACCRUAL_PREFIXES } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { escapedStartsWith } from "@/lib/db/insensitive-equals"

export interface OverlappingAutoAccrual {
  id: string
  rebateEarned: number
  payPeriodStart: Date
  payPeriodEnd: Date
}

export interface RebateOverlapRow {
  id: string
  rebateEarned: number
  payPeriodStart: string
  payPeriodEnd: string
}

export interface RebateOverlapResult {
  kind: "overlap"
  rows: RebateOverlapRow[]
}

export function toRebateOverlapResult(
  rows: OverlappingAutoAccrual[],
): RebateOverlapResult {
  return {
    kind: "overlap",
    rows: rows.map((r) => ({
      id: r.id,
      rebateEarned: r.rebateEarned,
      payPeriodStart: r.payPeriodStart.toISOString(),
      payPeriodEnd: r.payPeriodEnd.toISOString(),
    })),
  }
}

export async function findOverlappingAutoAccruals(
  tx: Prisma.TransactionClient,
  contractId: string,
  date: Date,
): Promise<OverlappingAutoAccrual[]> {
  const rows = await tx.rebate.findMany({
    where: {
      contractId,
      payPeriodStart: { lte: date },
      payPeriodEnd: { gte: date },
      OR: AUTO_ACCRUAL_PREFIXES.map((p) => ({ notes: escapedStartsWith(p) })),
    },
    select: {
      id: true,
      rebateEarned: true,
      payPeriodStart: true,
      payPeriodEnd: true,
    },
    orderBy: { payPeriodStart: "asc" },
  })
  return rows.map((r) => ({
    id: r.id,
    rebateEarned: Number(r.rebateEarned),
    payPeriodStart: r.payPeriodStart,
    payPeriodEnd: r.payPeriodEnd,
  }))
}
