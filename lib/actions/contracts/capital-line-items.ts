"use server"

import { z } from "zod"
import { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { lockContractRows } from "@/lib/contracts/tie-in-capital-link"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { logAudit } from "@/lib/audit"
import {
  normalizeCadence,
  normalizeCapitalLineItems,
  sumFinancedPrincipal,
  type NormalizedCapitalLineItem,
} from "@/lib/contracts/capital-line-items"
import type { AmortizationEntry } from "@/lib/rebates/engine/types"
import { UserFacingError } from "@/lib/action-result"
import {
  buildCustomAmortizationEntries,
  customScheduleBalanceProblem,
  customScheduleCadence,
  customScheduleProblem,
  normalizeCustomScheduleRows,
} from "@/lib/contracts/custom-capital-schedule"
import { contractParticipatingFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { invalidateContractAnalytics } from "@/lib/actions/analytics/_cache"

const customScheduleSchema = z.object({
  rows: z
    .array(
      z.object({
        periodNumber: z.number().int().min(1).max(600),
        amortizationDue: z.number().min(0),
      }),
    )
    .max(600),
})

export interface CustomCapitalScheduleResult {
  shape: "symmetrical" | "custom"
  rows: { periodNumber: number; amortizationDue: number }[]
  recomputeFailures: { step: string; reason: string }[]
}

const SCHEDULE_CONTRACT_SELECT = {
  id: true,
  name: true,
  vendorId: true,
  additionalVendorIds: true,
  facilityId: true,
  contractType: true,
  amortizationShape: true,
  contractFacilities: { select: { facilityId: true } },
  capitalLineItems: { orderBy: { createdAt: "asc" as const } },
  amortizationRows: {
    orderBy: { periodNumber: "asc" as const },
    select: { periodNumber: true, amortizationDue: true },
  },
} as const

const lineItemInputSchema = z.object({
  description: z.string().min(1, "Description required"),
  itemNumber: z.string().nullable().optional(),
  serialNumber: z.string().nullable().optional(),
  contractTotal: z.number().min(0),
  initialSales: z.number().min(0).default(0),
  interestRate: z.number().min(0).max(1).nullable().optional(),
  termMonths: z.number().int().min(0).nullable().optional(),
  paymentType: z.enum(["fixed", "variable"]).default("fixed"),
  paymentCadence: z
    .enum(["monthly", "quarterly", "semi_annual", "annual"])
    .default("monthly"),
})

type ScheduleLineItem = Pick<
  NormalizedCapitalLineItem,
  "contractTotal" | "initialSales" | "interestRate" | "paymentCadence"
>

function customScheduleEntriesOrThrow(
  lineItems: readonly ScheduleLineItem[],
  rows: { periodNumber: number; amortizationDue: number }[],
): AmortizationEntry[] {
  const problem = customScheduleProblem(rows)
  if (problem) throw new UserFacingError(`Capital schedule not saved: ${problem}`)
  const financedPrincipal = sumFinancedPrincipal(lineItems)
  if (lineItems.length === 0 || financedPrincipal <= 0) {
    throw new UserFacingError(
      "Capital schedule not saved: add a capital item with a financed amount before entering per-period amounts.",
    )
  }
  if (lineItems.length !== 1) {
    throw new UserFacingError(
      `Capital schedule not saved: per-period amounts need exactly one capital item, and this contract has ${lineItems.length}.`,
    )
  }
  const entries = buildCustomAmortizationEntries({
    financedPrincipal,
    annualInterestRate: lineItems[0]!.interestRate,
    cadence: customScheduleCadence(lineItems),
    rows,
  })
  const balanceProblem = customScheduleBalanceProblem(entries, financedPrincipal, {
    annualInterestRate: lineItems[0]!.interestRate,
  })
  if (balanceProblem) throw new UserFacingError(`Capital schedule not saved: ${balanceProblem}`)
  return entries
}

async function writeCustomScheduleRows(
  tx: Prisma.TransactionClient,
  contractId: string,
  facilityId: string,
  entries: readonly AmortizationEntry[],
): Promise<void> {
  await tx.contractAmortizationSchedule.deleteMany({ where: { contractId } })
  await tx.contractAmortizationSchedule.createMany({
    data: entries.map((e) => ({
      contractId,
      periodNumber: e.periodNumber,
      openingBalance: new Prisma.Decimal(e.openingBalance.toFixed(2)),
      interestCharge: new Prisma.Decimal(e.interestCharge.toFixed(2)),
      principalDue: new Prisma.Decimal(e.principalDue.toFixed(2)),
      amortizationDue: new Prisma.Decimal(e.amortizationDue.toFixed(2)),
      closingBalance: new Prisma.Decimal(e.closingBalance.toFixed(2)),
    })),
  })
  await tx.contract.update({
    where: contractOwnershipWhere(contractId, facilityId),
    data: { amortizationShape: "custom" },
  })
}

export type CapitalLineItemInput = z.infer<typeof lineItemInputSchema>

export async function getCapitalLineItems(contractId: string) {
  const { facility } = await requireFacility()
  await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  const rows = await prisma.contractCapitalLineItem.findMany({
    where: { contractId },
    orderBy: { createdAt: "asc" },
  })
  return serialize(rows)
}

export async function createCapitalLineItem(
  contractId: string,
  input: CapitalLineItemInput,
) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  const data = lineItemInputSchema.parse(input)
  const row = await prisma.contractCapitalLineItem.create({
    data: {
      contractId,
      description: data.description,
      itemNumber: data.itemNumber ?? null,
      serialNumber: data.serialNumber ?? null,
      contractTotal: new Prisma.Decimal(data.contractTotal),
      initialSales: new Prisma.Decimal(data.initialSales),
      interestRate:
        data.interestRate != null
          ? new Prisma.Decimal(data.interestRate)
          : null,
      termMonths: data.termMonths ?? null,
      paymentType: data.paymentType,
      paymentCadence: data.paymentCadence,
    },
  })
  return serialize(row)
}

export async function createCapitalLineItemSafe(
  contractId: string,
  input: CapitalLineItemInput,
): Promise<SafeResult<Awaited<ReturnType<typeof createCapitalLineItem>>>> {
  return toSafeResult(
    "createCapitalLineItem",
    { contractId, description: input.description },
    () => createCapitalLineItem(contractId, input),
  )
}

export async function getCustomCapitalSchedule(contractId: string): Promise<{
  shape: "symmetrical" | "custom"
  rows: { periodNumber: number; amortizationDue: number }[]
}> {
  const { facility } = await requireFacility()
  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: {
      amortizationShape: true,
      amortizationRows: {
        orderBy: { periodNumber: "asc" },
        select: { periodNumber: true, amortizationDue: true },
      },
    },
  })
  return serialize({
    shape: contract.amortizationShape,
    rows: contract.amortizationRows.map((r) => ({
      periodNumber: r.periodNumber,
      amortizationDue: Number(r.amortizationDue),
    })),
  })
}

export async function saveCustomCapitalSchedule(
  contractId: string,
  input: { rows: { periodNumber: number; amortizationDue: number }[] },
  options?: { skipRecompute?: boolean },
): Promise<CustomCapitalScheduleResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const parsed = customScheduleSchema.parse(input)
  const rows = normalizeCustomScheduleRows(parsed.rows)

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: SCHEDULE_CONTRACT_SELECT,
  })
  const before = {
    shape: contract.amortizationShape,
    rows: contract.amortizationRows.map((r) => ({
      periodNumber: r.periodNumber,
      amortizationDue: Number(r.amortizationDue),
    })),
  }

  if (rows.length === 0) {
    await prisma.$transaction(async (tx) => {
      await tx.contractAmortizationSchedule.deleteMany({ where: { contractId: contract.id } })
      await tx.contract.update({
        where: contractOwnershipWhere(contract.id, facility.id),
        data: { amortizationShape: "symmetrical" },
      })
    })
  } else {
    const entries = customScheduleEntriesOrThrow(normalizeCapitalLineItems(contract), rows)
    await prisma.$transaction(async (tx) => {
      await writeCustomScheduleRows(tx, contract.id, facility.id, entries)
    })
  }

  const after = {
    shape: rows.length === 0 ? ("symmetrical" as const) : ("custom" as const),
    rows: rows.map((r) => ({
      periodNumber: r.periodNumber,
      amortizationDue: r.amortizationDue,
    })),
  }
  await logAudit({
    userId: user.id,
    action: "contract.capital_schedule_updated",
    entityType: "contract",
    entityId: contract.id,
    metadata: { before, after },
  })

  let recomputeFailures: { step: string; reason: string }[] = []
  if (!options?.skipRecompute) {
    const facilityIds = contractParticipatingFacilityIds(contract)
    const report = await recomputeAccrualsAfterCogChange(
      facilityIds.length > 0 ? facilityIds : [facility.id],
      contractVendorIds(contract),
      { includeContractIds: [contract.id] },
    )
    recomputeFailures = accrualRecomputeWarnings(report)
  }
  await invalidateContractAnalytics(contract.id)

  return { ...after, recomputeFailures }
}

export async function saveCustomCapitalScheduleSafe(
  contractId: string,
  input: { rows: { periodNumber: number; amortizationDue: number }[] },
  options?: { skipRecompute?: boolean },
): Promise<SafeResult<CustomCapitalScheduleResult>> {
  return toSafeResult(
    "saveCustomCapitalSchedule",
    { contractId, rowCount: input.rows.length },
    () => saveCustomCapitalSchedule(contractId, input, options),
  )
}

const capitalItemsSaveSchema = z.object({
  items: z
    .array(lineItemInputSchema.extend({ id: z.string().min(1).optional() }))
    .max(50),
  schedule: customScheduleSchema.nullable(),
})

export type CapitalItemsSaveInput = z.input<typeof capitalItemsSaveSchema>

export interface CapitalItemsSaveResult {
  shape: "symmetrical" | "custom"
  recomputeFailures: { step: string; reason: string }[]
}

const SCHEDULE_RATE_TOLERANCE = 5e-5

const CAPITAL_ITEM_CONTRACT_TYPES = new Set(["capital", "tie_in"])

function scheduleTermsChanged(
  before: readonly (ScheduleLineItem & { id: string })[],
  after: readonly (ScheduleLineItem & { id?: string })[],
): boolean {
  if (before.length !== after.length) return true
  const byId = new Map(before.map((b) => [b.id, b]))
  return after.some((a) => {
    const b = a.id ? byId.get(a.id) : undefined
    if (!b) return true
    return (
      Math.abs(a.contractTotal - b.contractTotal) > 0.005 ||
      Math.abs(a.initialSales - b.initialSales) > 0.005 ||
      Math.abs(a.interestRate - b.interestRate) > SCHEDULE_RATE_TOLERANCE ||
      a.paymentCadence !== b.paymentCadence
    )
  })
}

export async function saveContractCapitalItems(
  contractId: string,
  input: CapitalItemsSaveInput,
  options?: { skipRecompute?: boolean },
): Promise<SafeResult<CapitalItemsSaveResult>> {
  return toSafeResult(
    "saveContractCapitalItems",
    { contractId, itemCount: input.items.length },
    async () => {
      const { facility, user } = await requireFacility()
      await requireCanMutate()
      const parsed = capitalItemsSaveSchema.parse(input)

      const owned = await prisma.contract.findFirstOrThrow({
        where: contractOwnershipWhere(contractId, facility.id),
        select: { id: true },
      })

      const saved = await prisma.$transaction(async (tx) => {
        await lockContractRows(tx, [{ id: owned.id, mode: "update" }])
        const contract = await tx.contract.findFirstOrThrow({
          where: contractOwnershipWhere(owned.id, facility.id),
          select: SCHEDULE_CONTRACT_SELECT,
        })
        if (!CAPITAL_ITEM_CONTRACT_TYPES.has(contract.contractType)) {
          throw new UserFacingError(
            "Capital items can be saved only on a capital or tie-in contract. Nothing was changed.",
          )
        }
        const existing = normalizeCapitalLineItems(contract)
        if (parsed.items.length === 0 && existing.length > 0) {
          throw new UserFacingError(
            "A capital or tie-in contract needs at least one capital item. The stored items were kept.",
          )
        }
        const existingIds = new Set(existing.map((i) => i.id))
        const unknown = parsed.items.find((i) => i.id && !existingIds.has(i.id))
        if (unknown) {
          throw new UserFacingError(
            "A capital item on this form no longer exists on the contract. Reload the page and try again.",
          )
        }
        const keptIds = new Set(parsed.items.map((i) => i.id).filter((id): id is string => !!id))
        const deleteIds = existing.filter((i) => !keptIds.has(i.id)).map((i) => i.id)

        const afterItems: (ScheduleLineItem & { id?: string })[] = parsed.items.map((i) => ({
          ...(i.id ? { id: i.id } : {}),
          contractTotal: i.contractTotal,
          initialSales: i.initialSales,
          interestRate: i.interestRate ?? 0,
          paymentCadence: normalizeCadence(i.paymentCadence),
        }))
        const storedRows = contract.amortizationRows.map((r) => ({
          periodNumber: r.periodNumber,
          amortizationDue: Number(r.amortizationDue),
        }))

        let scheduleWrite: "none" | "reset" | AmortizationEntry[] = "none"
        if (parsed.schedule) {
          const rows = normalizeCustomScheduleRows(parsed.schedule.rows)
          if (rows.length > 0) {
            scheduleWrite = customScheduleEntriesOrThrow(afterItems, rows)
          } else if (contract.amortizationShape === "custom" || storedRows.length > 0) {
            scheduleWrite = "reset"
          }
        } else if (
          contract.amortizationShape === "custom" &&
          storedRows.length > 0 &&
          scheduleTermsChanged(existing, afterItems)
        ) {
          scheduleWrite = customScheduleEntriesOrThrow(afterItems, storedRows)
        }

        if (deleteIds.length > 0) {
          await tx.contractCapitalLineItem.deleteMany({
            where: { id: { in: deleteIds }, contractId: contract.id },
          })
        }
        const updatedIds: string[] = []
        const createdIds: string[] = []
        for (const item of parsed.items) {
          const data = {
            description: item.description,
            itemNumber: item.itemNumber ?? null,
            serialNumber: item.serialNumber ?? null,
            contractTotal: new Prisma.Decimal(item.contractTotal),
            initialSales: new Prisma.Decimal(item.initialSales),
            interestRate:
              item.interestRate != null ? new Prisma.Decimal(item.interestRate) : null,
            termMonths: item.termMonths ?? null,
            paymentType: item.paymentType,
            paymentCadence: item.paymentCadence,
          }
          if (item.id) {
            await tx.contractCapitalLineItem.update({
              where: { id: item.id, contractId: contract.id },
              data,
            })
            updatedIds.push(item.id)
          } else {
            const created = await tx.contractCapitalLineItem.create({
              data: { ...data, contractId: contract.id },
              select: { id: true },
            })
            createdIds.push(created.id)
          }
        }
        if (scheduleWrite === "reset") {
          await tx.contractAmortizationSchedule.deleteMany({ where: { contractId: contract.id } })
          await tx.contract.update({
            where: contractOwnershipWhere(contract.id, facility.id),
            data: { amortizationShape: "symmetrical" },
          })
        } else if (scheduleWrite !== "none") {
          await writeCustomScheduleRows(tx, contract.id, facility.id, scheduleWrite)
        }
        return { contract, existing, storedRows, scheduleWrite, deleteIds, updatedIds, createdIds }
      })
      const { contract, existing, storedRows, scheduleWrite } = saved

      await logAudit({
        userId: user.id,
        action: "contract.capital_items_updated",
        entityType: "contract",
        entityId: contract.id,
        metadata: {
          before: existing.map((i) => ({
            id: i.id,
            contractTotal: i.contractTotal,
            initialSales: i.initialSales,
            interestRate: i.interestRate,
            paymentCadence: i.paymentCadence,
          })),
          createdIds: saved.createdIds,
          updatedIds: saved.updatedIds,
          deletedIds: saved.deleteIds,
        },
      })

      const shape: "symmetrical" | "custom" =
        scheduleWrite === "reset"
          ? "symmetrical"
          : scheduleWrite === "none"
            ? contract.amortizationShape === "custom"
              ? "custom"
              : "symmetrical"
            : "custom"
      if (scheduleWrite !== "none") {
        await logAudit({
          userId: user.id,
          action: "contract.capital_schedule_updated",
          entityType: "contract",
          entityId: contract.id,
          metadata: {
            before: { shape: contract.amortizationShape, rows: storedRows },
            after: {
              shape,
              rows:
                scheduleWrite === "reset"
                  ? []
                  : scheduleWrite.map((e) => ({
                      periodNumber: e.periodNumber,
                      amortizationDue: e.amortizationDue,
                    })),
            },
          },
        })
      }

      let recomputeFailures: { step: string; reason: string }[] = []
      if (!options?.skipRecompute) {
        const facilityIds = contractParticipatingFacilityIds(contract)
        const report = await recomputeAccrualsAfterCogChange(
          facilityIds.length > 0 ? facilityIds : [facility.id],
          contractVendorIds(contract),
          { includeContractIds: [contract.id] },
        )
        recomputeFailures = accrualRecomputeWarnings(report)
      }
      await invalidateContractAnalytics(contract.id)
      return { shape, recomputeFailures }
    },
  )
}
