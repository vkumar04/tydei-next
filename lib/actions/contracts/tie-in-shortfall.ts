"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import type { TrueUpShortfallHandling } from "@/lib/generated/prisma/client"
import {
  recomputeTieInShortfallLedgerWithFacility,
  type RecomputeTieInShortfallResult,
} from "@/lib/contracts/recompute/tie-in-shortfall-engine"

export type { RecomputeTieInShortfallResult } from "@/lib/contracts/recompute/tie-in-shortfall-engine"

export async function recomputeTieInShortfallLedger(
  contractId: string,
): Promise<RecomputeTieInShortfallResult> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  return recomputeTieInShortfallLedgerWithFacility(contractId, facility.id)
}

export interface TieInShortfallLedgerRow {
  id: string
  contractId: string
  lineItemId: string | null
  periodNumber: number
  scheduledDue: number
  rebateEarned: number
  periodShortfall: number
  carriedForwardBalance: number
  runningBalance: number
  shortfallHandling: TrueUpShortfallHandling
}

export async function getTieInShortfallLedger(
  contractId: string,
): Promise<TieInShortfallLedgerRow[]> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  if (!contract) return []

  const rows = await prisma.contractTieInShortfallLedger.findMany({
    where: { contractId },
    orderBy: [{ lineItemId: "asc" }, { periodNumber: "asc" }],
  })

  return rows.map((r) => ({
    id: r.id,
    contractId: r.contractId,
    lineItemId: r.lineItemId,
    periodNumber: r.periodNumber,
    scheduledDue: Number(r.scheduledDue),
    rebateEarned: Number(r.rebateEarned),
    periodShortfall: Number(r.periodShortfall),
    carriedForwardBalance: Number(r.carriedForwardBalance),
    runningBalance: Number(r.runningBalance),
    shortfallHandling: r.shortfallHandling,
  }))
}
