"use server"

import { z } from "zod"
import { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere, contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { logAudit } from "@/lib/audit"
import {
  normalizeCapitalLineItems,
  sumFinancedPrincipal,
} from "@/lib/contracts/capital-line-items"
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

export async function updateCapitalLineItem(
  itemId: string,
  input: Partial<CapitalLineItemInput>,
) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const existing = await prisma.contractCapitalLineItem.findUniqueOrThrow({
    where: { id: itemId, contract: contractsOwnedByFacility(facility.id) },
    select: { contractId: true },
  })
  await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(existing.contractId, facility.id),
    select: { id: true },
  })
  const data = lineItemInputSchema.partial().parse(input)
  const row = await prisma.contractCapitalLineItem.update({
    where: { id: itemId },
    data: {
      ...(data.description !== undefined && { description: data.description }),
      ...(data.itemNumber !== undefined && {
        itemNumber: data.itemNumber ?? null,
      }),
      ...(data.serialNumber !== undefined && {
        serialNumber: data.serialNumber ?? null,
      }),
      ...(data.contractTotal !== undefined && {
        contractTotal: new Prisma.Decimal(data.contractTotal),
      }),
      ...(data.initialSales !== undefined && {
        initialSales: new Prisma.Decimal(data.initialSales),
      }),
      ...(data.interestRate !== undefined && {
        interestRate:
          data.interestRate != null
            ? new Prisma.Decimal(data.interestRate)
            : null,
      }),
      ...(data.termMonths !== undefined && {
        termMonths: data.termMonths ?? null,
      }),
      ...(data.paymentType !== undefined && { paymentType: data.paymentType }),
      ...(data.paymentCadence !== undefined && {
        paymentCadence: data.paymentCadence,
      }),
    },
  })
  return serialize(row)
}

export async function deleteCapitalLineItem(itemId: string) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const existing = await prisma.contractCapitalLineItem.findUniqueOrThrow({
    where: { id: itemId, contract: contractsOwnedByFacility(facility.id) },
    select: { contractId: true },
  })
  await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(existing.contractId, facility.id),
    select: { id: true },
  })
  await prisma.contractCapitalLineItem.delete({ where: { id: itemId } })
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
    const problem = customScheduleProblem(rows)
    if (problem) throw new Error(`Capital schedule not saved: ${problem}`)
    const lineItems = normalizeCapitalLineItems(contract)
    const financedPrincipal = sumFinancedPrincipal(lineItems)
    if (lineItems.length === 0 || financedPrincipal <= 0) {
      throw new Error(
        "Capital schedule not saved: add a capital item with a financed amount before entering per-period amounts.",
      )
    }
    if (lineItems.length !== 1) {
      throw new Error(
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
    if (balanceProblem) throw new Error(`Capital schedule not saved: ${balanceProblem}`)
    await prisma.$transaction(async (tx) => {
      await tx.contractAmortizationSchedule.deleteMany({ where: { contractId: contract.id } })
      await tx.contractAmortizationSchedule.createMany({
        data: entries.map((e) => ({
          contractId: contract.id,
          periodNumber: e.periodNumber,
          openingBalance: new Prisma.Decimal(e.openingBalance.toFixed(2)),
          interestCharge: new Prisma.Decimal(e.interestCharge.toFixed(2)),
          principalDue: new Prisma.Decimal(e.principalDue.toFixed(2)),
          amortizationDue: new Prisma.Decimal(e.amortizationDue.toFixed(2)),
          closingBalance: new Prisma.Decimal(e.closingBalance.toFixed(2)),
        })),
      })
      await tx.contract.update({
        where: contractOwnershipWhere(contract.id, facility.id),
        data: { amortizationShape: "custom" },
      })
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
