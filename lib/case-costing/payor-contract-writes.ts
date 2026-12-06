import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { canonicalizePayorName } from "./payor-name"
import { payorDayKey } from "./payor-contract-term"
import {
  mergePayorCptRates,
  payorCptRateKey,
  type IncomingPayorCptRate,
} from "./payor-cpt-rates-merge"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"

export async function findDuplicatePayorContract(
  tx: Prisma.TransactionClient,
  input: {
    facilityId: string
    payorName: string
    contractNumber: string
    excludeId?: string
  },
): Promise<{ id: string; payorName: string } | null> {
  const key = canonicalizePayorName(input.payorName)
  if (!key) return null
  const candidates = await tx.payorContract.findMany({
    where: {
      facilityId: input.facilityId,
      contractNumber: insensitiveEquals(input.contractNumber.trim()),
      ...(input.excludeId && { id: { not: input.excludeId } }),
    },
    select: { id: true, payorName: true },
  })
  return candidates.find((c) => canonicalizePayorName(c.payorName) === key) ?? null
}

export async function assertNoDuplicatePayorContract(
  tx: Prisma.TransactionClient,
  input: {
    facilityId: string
    payorName: string
    contractNumber: string
    excludeId?: string
  },
): Promise<void> {
  const dup = await findDuplicatePayorContract(tx, input)
  if (dup) {
    throw new Error(
      `A payor contract for "${dup.payorName}" with contract number "${input.contractNumber.trim()}" already exists at this facility.`,
    )
  }
}

export async function lockPayorContractRow(
  tx: Prisma.TransactionClient,
  scope: { id: string; facilityId?: string },
): Promise<void> {
  if (scope.facilityId === undefined) {
    await tx.$queryRaw`SELECT id FROM payor_contract WHERE id = ${scope.id} FOR UPDATE`
    return
  }
  await tx.$queryRaw`SELECT id FROM payor_contract WHERE id = ${scope.id} AND "facilityId" = ${scope.facilityId} FOR UPDATE`
}

export function assertPayorTermOrder(
  effectiveDate: Date | string,
  expirationDate: Date | string,
): void {
  const start = payorDayKey(effectiveDate)
  const end = payorDayKey(expirationDate)
  if (start === null || end === null) {
    throw new Error("Payor contract dates must be valid calendar dates.")
  }
  if (end < start) {
    throw new Error("Payor contract expiration date is before its effective date.")
  }
}

export interface PayorRateImportResult {
  imported: number
  added: number
  replaced: number
  total: number
}

export async function importPayorCptRatesAtomically(
  scope: { id: string; facilityId?: string },
  rates: readonly IncomingPayorCptRate[],
): Promise<PayorRateImportResult & { facilityId: string }> {
  return prisma.$transaction(async (tx) => {
    await lockPayorContractRow(tx, scope)
    const contract = await tx.payorContract.findFirst({
      where: {
        id: scope.id,
        ...(scope.facilityId !== undefined && { facilityId: scope.facilityId }),
      },
      select: { id: true, facilityId: true, cptRates: true },
    })
    if (!contract) throw new Error("Payor contract not found")
    const merged = mergePayorCptRates(contract.cptRates, rates)
    await tx.payorContract.update({
      where: { id: contract.id, facilityId: contract.facilityId },
      data: { cptRates: merged.rates as Prisma.InputJsonValue },
    })
    return {
      facilityId: contract.facilityId,
      imported: merged.added + merged.replaced,
      added: merged.added,
      replaced: merged.replaced,
      total: merged.rates.length,
    }
  })
}

export interface PayorRateRemovalResult {
  facilityId: string
  removed: Record<string, unknown>[]
  total: number
}

export async function removePayorCptRateAtomically(
  scope: { id: string; facilityId?: string },
  rateKey: string,
): Promise<PayorRateRemovalResult> {
  return prisma.$transaction(async (tx) => {
    await lockPayorContractRow(tx, scope)
    const contract = await tx.payorContract.findFirst({
      where: {
        id: scope.id,
        ...(scope.facilityId !== undefined && { facilityId: scope.facilityId }),
      },
      select: { id: true, facilityId: true, cptRates: true },
    })
    if (!contract) throw new Error("Payor contract not found")
    const stored: unknown[] = Array.isArray(contract.cptRates) ? contract.cptRates : []
    const kept: unknown[] = []
    const removed: Record<string, unknown>[] = []
    for (const row of stored) {
      if (row && typeof row === "object" && !Array.isArray(row)) {
        const r = row as Record<string, unknown>
        if (payorCptRateKey(r) === rateKey) {
          removed.push(r)
          continue
        }
      }
      kept.push(row)
    }
    if (removed.length === 0) {
      throw new Error("That CPT rate is no longer on this contract. Reload the rates and try again.")
    }
    await tx.payorContract.update({
      where: { id: contract.id, facilityId: contract.facilityId },
      data: { cptRates: kept as Prisma.InputJsonValue },
    })
    return { facilityId: contract.facilityId, removed, total: kept.length }
  })
}

export function defaultPayorContractNumber(effectiveDate: string): string {
  return `Effective ${effectiveDate}`
}
