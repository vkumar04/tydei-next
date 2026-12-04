"use server"

import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { contractAnchorFacilityId } from "@/lib/contracts/contract-facility-scope"
import type {
  Credit,
  Payment,
  Prisma,
  Rebate,
} from "@/lib/generated/prisma/client"
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import {
  invalidateContractAnalytics,
  invalidateFacilityAnalytics,
} from "@/lib/actions/analytics/_cache"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
  computeSyntheticContractPeriods,
  PERIODS_CONTRACT_SELECT,
  type PeriodsContract,
} from "@/lib/contracts/synthetic-periods"
import {
  MANUAL_ADJUSTMENT_PREFIX,
  isEngineAccrualNotes,
  preserveEngineAccrualPrefix,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { tieInSiblingContractWhere } from "@/lib/contracts/tie-in-capital-link"
import {
  findOverlappingAutoAccruals,
  toRebateOverlapResult,
  type RebateOverlapResult,
} from "@/lib/contracts/recompute/rebate-overlap"

type CreateContractTransactionResult =
  | RebateOverlapResult
  | { kind: "rebate"; row: Rebate }
  | { kind: "payment"; row: Payment }
  | { kind: "credit"; row: Credit }

async function revalidateCapitalRoutes(contractId: string): Promise<void> {
  try {
    const c = await prisma.contract.findUnique({
      where: { id: contractId },
      select: { tieInCapitalContractId: true, facilityId: true, vendorId: true },
    })
    revalidatePath(`/dashboard/contracts/${contractId}`)
    await invalidateContractAnalytics(contractId)
    if (c?.facilityId) await invalidateFacilityAnalytics(c.facilityId)
    if (c?.tieInCapitalContractId) {
      revalidatePath(`/dashboard/contracts/${c.tieInCapitalContractId}`)
      await invalidateContractAnalytics(c.tieInCapitalContractId)
    }
    const siblings = await prisma.contract.findMany({
      where: c
        ? tieInSiblingContractWhere({ id: contractId, facilityId: c.facilityId, vendorId: c.vendorId })
        : { id: { in: [] } },
      select: { id: true },
    })
    for (const s of siblings) {
      revalidatePath(`/dashboard/contracts/${s.id}`)
      await invalidateContractAnalytics(s.id)
    }
  } catch {
  }
}

export async function getContractPeriods(contractId: string) {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: PERIODS_CONTRACT_SELECT,
  })
  return _buildContractPeriods(contract, facility.id)
}

export async function getVendorContractPeriods(contractId: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const contract = await prisma.contract.findFirstOrThrow({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: PERIODS_CONTRACT_SELECT,
  })
  const anchorFacilityId = contractAnchorFacilityId(contract)
  if (!anchorFacilityId) return serialize([])
  return _buildContractPeriods(contract, anchorFacilityId)
}

async function _buildContractPeriods(
  contract: PeriodsContract,
  facilityId: string,
) {
  const persisted = await prisma.contractPeriod.findMany({
    where: { contractId: contract.id },
    orderBy: { periodStart: "desc" },
  })
  if (persisted.length > 0) return serialize(persisted)

  return serialize(await computeSyntheticContractPeriods(contract, facilityId))
}

export async function createContractTransaction(input: {
  contractId: string
  type: "rebate" | "credit" | "payment"
  amount: number
  description: string
  date: string
  rebateKind?: "earned" | "collected"
  quantity?: number
  rebateId?: string
  confirmOverlap?: boolean
}): Promise<CreateContractTransactionResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })

  const txnDate = new Date(input.date)

  if (input.type === "rebate") {
    const kind: "earned" | "collected" = input.rebateKind ?? "earned"
    const qty =
      kind === "earned" &&
      typeof input.quantity === "number" &&
      Number.isFinite(input.quantity) &&
      input.quantity > 0
        ? input.quantity
        : null
    const descriptionForNotes = input.description.trim().length > 0
      ? input.description
      : kind === "collected"
        ? `Collected payment: $${input.amount.toLocaleString()} received ${txnDate.toDateString()}`
        : `Rebate earned (manual): $${input.amount.toLocaleString()}`
    const notes =
      qty != null ? `${descriptionForNotes} (Qty: ${qty})` : descriptionForNotes

    if (kind === "collected") {
      const rebateSelect = {
        id: true,
        rebateEarned: true,
        rebateCollected: true,
        collectionDate: true,
        notes: true,
      } as const
      const collected = await prisma.$transaction(async (tx) => {
        const matchInWindow = async () =>
          tx.rebate.findFirst({
            where: {
              contractId: input.contractId,
              collectionDate: null,
              rebateEarned: { gt: 0 },
              payPeriodStart: { lte: txnDate },
              payPeriodEnd: { gte: txnDate },
            },
            orderBy: { payPeriodEnd: "asc" },
            select: rebateSelect,
          })
        const matchOldestUncollected = async () =>
          tx.rebate.findFirst({
            where: {
              contractId: input.contractId,
              collectionDate: null,
              rebateEarned: { gt: 0 },
            },
            orderBy: { payPeriodEnd: "asc" },
            select: rebateSelect,
          })
        const target = input.rebateId
          ? await tx.rebate.findFirst({
              where: { id: input.rebateId, contractId: input.contractId },
              select: rebateSelect,
            })
          : ((await matchInWindow()) ?? (await matchOldestUncollected()))

        if (target) {
          const priorCollected = Number(target.rebateCollected ?? 0)
          const nextCollected = priorCollected + input.amount
          const mergedNotes = [
            target.notes ?? "",
            `Collected ${txnDate.toDateString()}: ${descriptionForNotes}`,
          ]
            .filter((s) => s.length > 0)
            .join(" — ")
          return tx.rebate.update({
            where: { id: target.id, contractId: input.contractId },
            data: {
              rebateCollected: nextCollected,
              collectionDate: txnDate,
              notes: mergedNotes,
            },
          })
        }
        return tx.rebate.create({
          data: {
            contractId: input.contractId,
            facilityId: facility.id,
            rebateEarned: 0,
            rebateCollected: input.amount,
            payPeriodStart: txnDate,
            payPeriodEnd: txnDate,
            collectionDate: txnDate,
            notes: `[out-of-band] ${descriptionForNotes}`,
          },
        })
      })
      await revalidateCapitalRoutes(input.contractId)
      return serialize({ kind: "rebate" as const, row: collected })
    }

    const earned = await prisma.$transaction(
      async (tx): Promise<RebateOverlapResult | { kind: "rebate"; row: Rebate }> => {
        const overlaps = await findOverlappingAutoAccruals(
          tx,
          input.contractId,
          txnDate,
        )
        if (overlaps.length > 0 && input.confirmOverlap !== true) {
          return toRebateOverlapResult(overlaps)
        }
        const row = await tx.rebate.create({
          data: {
            contractId: input.contractId,
            facilityId: facility.id,
            rebateEarned: input.amount,
            rebateCollected: 0,
            payPeriodStart: txnDate,
            payPeriodEnd: txnDate,
            collectionDate: null,
            notes:
              overlaps.length > 0 ? `${MANUAL_ADJUSTMENT_PREFIX} ${notes}` : notes,
          },
        })
        return { kind: "rebate", row }
      },
    )
    if (earned.kind === "overlap") return earned
    await revalidateCapitalRoutes(input.contractId)
    return serialize(earned)
  }

  if (input.type === "payment") {
    const payment = await prisma.payment.create({
      data: {
        contractId: input.contractId,
        facilityId: facility.id,
        paymentDate: txnDate,
        paymentAmount: input.amount,
        paymentType: "manual",
        notes: input.description,
        createdById: user.id,
      },
    })
    await revalidateCapitalRoutes(input.contractId)
    return serialize({ kind: "payment" as const, row: payment })
  }

  const credit = await prisma.credit.create({
    data: {
      contractId: input.contractId,
      facilityId: facility.id,
      creditDate: txnDate,
      creditAmount: input.amount,
      creditReason: input.description,
      notes: input.description,
      createdById: user.id,
    },
  })
  await revalidateCapitalRoutes(input.contractId)
  return serialize({ kind: "credit" as const, row: credit })
}

export interface LedgerCreditPayment {
  id: string
  kind: "credit" | "payment"
  date: string
  amount: number
  notes: string | null
}

export async function getContractCreditsAndPayments(
  contractId: string,
): Promise<LedgerCreditPayment[]> {
  const { facility } = await requireFacility()
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  const [payments, credits] = await Promise.all([
    prisma.payment.findMany({
      where: { contractId },
      select: { id: true, paymentDate: true, paymentAmount: true, notes: true },
      orderBy: { paymentDate: "desc" },
    }),
    prisma.credit.findMany({
      where: { contractId },
      select: {
        id: true,
        creditDate: true,
        creditAmount: true,
        creditReason: true,
        notes: true,
      },
      orderBy: { creditDate: "desc" },
    }),
  ])
  const rows: LedgerCreditPayment[] = [
    ...payments.map((p) => ({
      id: p.id,
      kind: "payment" as const,
      date: p.paymentDate.toISOString(),
      amount: Number(p.paymentAmount),
      notes: p.notes,
    })),
    ...credits.map((c) => ({
      id: c.id,
      kind: "credit" as const,
      date: c.creditDate.toISOString(),
      amount: Number(c.creditAmount),
      notes: c.notes ?? c.creditReason,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date))
  return serialize(rows)
}

export async function getContractRebates(contractId: string) {
  const { facility } = await requireFacility()

  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })

  const today = new Date()
  const rows = await prisma.rebate.findMany({
    where: {
      contractId,
      payPeriodEnd: { lte: today },
    },
    orderBy: { payPeriodEnd: "desc" },
    select: {
      id: true,
      rebateEarned: true,
      rebateCollected: true,
      payPeriodStart: true,
      payPeriodEnd: true,
      collectionDate: true,
      notes: true,
      createdAt: true,
    },
  })

  return serialize(rows)
}

interface UpdateContractTransactionInput {
  id: string
  contractId: string
  rebateEarned?: number
  rebateCollected?: number
  collectionDate?: string | null
  quantity?: number | null
  notes?: string
}

export async function updateContractTransaction(
  input: UpdateContractTransactionInput,
): Promise<void> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })
  const rebate = await prisma.rebate.findFirstOrThrow({
    where: { id: input.id, contractId: input.contractId },
    select: { contractId: true, notes: true },
  })

  const data: Prisma.RebateUpdateInput = {}
  if (input.rebateCollected !== undefined) {
    data.rebateCollected = input.rebateCollected
  }
  if (input.rebateEarned !== undefined) {
    if (isEngineAccrualNotes(rebate.notes)) {
      throw new Error(
        "Earned amount on auto-accrual rows is engine-owned. Edit the term's tiers or click Recompute instead.",
      )
    }
    if (input.rebateEarned < 0) {
      throw new Error("Earned amount cannot be negative")
    }
    data.rebateEarned = input.rebateEarned
  }
  if (input.collectionDate !== undefined) {
    data.collectionDate =
      input.collectionDate === null ? null : new Date(input.collectionDate)
  }
  if (input.notes !== undefined) {
    data.notes = preserveEngineAccrualPrefix(rebate.notes, input.notes)
  }

  await prisma.rebate.update({ where: { id: input.id }, data })
  await revalidateCapitalRoutes(input.contractId)
}

export async function deleteContractTransaction(input: {
  id: string
  contractId: string
}): Promise<void> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })
  const rebate = await prisma.rebate.findFirstOrThrow({
    where: { id: input.id, contractId: input.contractId },
    select: { contractId: true, notes: true },
  })
  if (isEngineAccrualNotes(rebate.notes)) {
    throw new Error(
      "Cannot delete an auto-accrual row. Uncollect instead, or run Recompute Earned Rebates.",
    )
  }
  await prisma.rebate.delete({
    where: { id: input.id, contractId: input.contractId },
  })
  await revalidateCapitalRoutes(input.contractId)
}
