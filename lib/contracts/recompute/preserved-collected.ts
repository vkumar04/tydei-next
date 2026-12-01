import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  AUTO_ACCRUAL_PREFIXES,
  AUTO_TRUE_UP_PREFIX,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { ENGINE_VERSION } from "@/lib/rebates/engine-version"

const dateKey = (d: Date | string): string =>
  new Date(d).toISOString().slice(0, 10)

export function periodKey(start: Date | string, end: Date | string): string {
  return `${dateKey(start)}|${dateKey(end)}`
}

export function termPeriodKey(
  termId: string | null,
  start: Date | string,
  end: Date | string,
): string {
  return `${termId ?? ""}#${periodKey(start, end)}`
}

export interface CollectedLedger {
  totals: Map<string, number>
}

export function emptyCollectedLedger(): CollectedLedger {
  return { totals: new Map() }
}

export function collectedLedgerFromRows(
  rows: readonly {
    termId: string | null
    payPeriodStart: Date | string
    payPeriodEnd: Date | string
    rebateEarned: unknown
  }[],
  legacyTermId: string | null = null,
): CollectedLedger {
  const totals = new Map<string, number>()
  for (const r of rows) {
    const key = termPeriodKey(r.termId ?? legacyTermId, r.payPeriodStart, r.payPeriodEnd)
    totals.set(key, round2((totals.get(key) ?? 0) + Number(r.rebateEarned ?? 0)))
  }
  return { totals }
}

export async function loadPreservedCollectedPeriods(input: {
  contractId: string
  termIds: readonly string[]
  legacyNotesPrefix: string
  legacyTermId?: string | null
  isTieIn?: boolean
}): Promise<CollectedLedger> {
  if (input.isTieIn) return emptyCollectedLedger()
  const legacyTermId = input.legacyTermId ?? null
  const collected = await prisma.rebate.findMany({
    where: {
      contractId: input.contractId,
      collectionDate: { not: null },
      OR: [
        ...(input.termIds.length > 0
          ? [
              {
                termId: { in: [...input.termIds] },
                OR: AUTO_ACCRUAL_PREFIXES.map((p) => ({ notes: { startsWith: p } })),
              },
            ]
          : []),
        { termId: null, notes: { startsWith: input.legacyNotesPrefix } },
        ...(legacyTermId === null
          ? [{ termId: null, notes: { startsWith: AUTO_TRUE_UP_PREFIX } }]
          : []),
      ],
    },
    select: {
      termId: true,
      payPeriodStart: true,
      payPeriodEnd: true,
      rebateEarned: true,
    },
  })
  return collectedLedgerFromRows(collected, legacyTermId)
}

export interface AccrualCandidate {
  termId: string | null
  periodStart: Date
  periodEnd: Date
  rebateEarned: number
  emit: boolean
  row: Prisma.RebateCreateManyInput
}

export interface ReconciledAccrual {
  rows: Prisma.RebateCreateManyInput[]
  sumEarned: number
  trueUps: number
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function money(n: number): string {
  return `$${Math.abs(n).toFixed(2)}`
}

export function reconcileWithCollected(
  candidates: readonly AccrualCandidate[],
  ledger: CollectedLedger,
): ReconciledAccrual {
  const rows: Prisma.RebateCreateManyInput[] = []
  let sumEarned = 0
  let trueUps = 0
  for (const c of candidates) {
    const collected = ledger.totals.get(termPeriodKey(c.termId, c.periodStart, c.periodEnd))
    if (collected !== undefined) {
      const recomputed = round2(c.rebateEarned)
      const delta = round2(recomputed - collected)
      if (Math.abs(delta) >= 0.005) {
        rows.push({
          contractId: c.row.contractId,
          facilityId: c.row.facilityId,
          termId: c.termId,
          rebateEarned: delta,
          rebateCollected: 0,
          payPeriodStart: c.periodStart,
          payPeriodEnd: c.periodEnd,
          collectionDate: null,
          notes: `${AUTO_TRUE_UP_PREFIX}${c.termId ? ` term:${c.termId}` : ""} · recomputed ${money(recomputed)} vs collected ${money(collected)} → ${delta < 0 ? "−" : "+"}${money(delta)}`,
          engineVersion: ENGINE_VERSION,
          engineWarnings: null,
        })
        sumEarned += delta
        trueUps += 1
      }
      continue
    }
    if (
      c.termId !== null &&
      ledger.totals.has(termPeriodKey(null, c.periodStart, c.periodEnd))
    ) {
      continue
    }
    if (!c.emit) continue
    rows.push({ ...c.row, termId: c.termId })
    sumEarned += c.rebateEarned
  }
  return { rows, sumEarned, trueUps }
}

export function termAccrualWipe(input: {
  contractId: string
  termPrefix: string
  termId: string
  isTieIn?: boolean
}): Prisma.RebateWhereInput {
  return {
    contractId: input.contractId,
    ...(input.isTieIn ? {} : { collectionDate: null }),
    OR: [
      { notes: { startsWith: input.termPrefix } },
      { termId: input.termId, notes: { startsWith: AUTO_TRUE_UP_PREFIX } },
    ],
  }
}
