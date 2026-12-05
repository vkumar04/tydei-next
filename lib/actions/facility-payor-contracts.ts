"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import type { CreatePayorContractInput, UpdatePayorContractInput } from "@/lib/validators/payor-contracts"
import {
  createPayorContractSchema,
  updatePayorContractSchema,
  payorContractRateSchema,
} from "@/lib/validators/payor-contracts"
import {
  multiProcedureRuleToJson,
  parseMultiProcedureRule,
} from "@/lib/case-costing/multi-procedure-rule"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { keyBelongsToTenant } from "@/lib/uploads/key-policy"
import { deleteFile as deleteObjectFromStorage } from "@/lib/storage"
import {
  assertNoDuplicatePayorContract,
  assertPayorTermOrder,
  defaultPayorContractNumber,
  importPayorCptRatesAtomically,
  lockPayorContractRow,
} from "@/lib/case-costing/payor-contract-writes"
import {
  countStrandedPayorLinks,
  payorTermOrStatusChanged,
} from "@/lib/case-costing/stranded-payor-links"

export async function createFacilityPayorContract(input: CreatePayorContractInput) {
  const session = await requireFacility()
  await requireCanMutate()

  const parsed = createPayorContractSchema.parse(input)

  const contractNumber =
    parsed.contractNumber?.trim() || defaultPayorContractNumber(parsed.effectiveDate)

  const cptRates = z.array(payorContractRateSchema).parse(parsed.cptRates)
  const grouperRates = parsed.grouperRates

  if (
    parsed.s3Key &&
    !keyBelongsToTenant(parsed.s3Key, [session.facility.id, session.user.id])
  ) {
    throw new Error(
      "Archived document key was not uploaded by this account — re-upload the file and try again.",
    )
  }

  assertPayorTermOrder(parsed.effectiveDate, parsed.expirationDate)

  const contract = await prisma.$transaction(async (tx) => {
    await assertNoDuplicatePayorContract(tx, {
      facilityId: session.facility.id,
      payorName: parsed.payorName,
      contractNumber,
    })
    return tx.payorContract.create({
      data: {
        payorName: parsed.payorName,
        payorType: parsed.payorType,
        facilityId: session.facility.id,
        contractNumber,
        effectiveDate: new Date(parsed.effectiveDate),
        expirationDate: new Date(parsed.expirationDate),
        status: parsed.status ?? "active",
        cptRates: JSON.parse(JSON.stringify(cptRates)),
        grouperRates: JSON.parse(JSON.stringify(grouperRates)),
        multiProcedureRule: multiProcedureRuleToJson(parsed.multiProcedureRule ?? null),
        implantPassthrough: parsed.implantPassthrough,
        implantMarkup: parsed.implantMarkup,
        notes: parsed.notes,
        fileName: parsed.fileName,
        s3Key: parsed.s3Key,
        uploadedBy: session.user.id,
      },
    })
  })

  await logAudit({
    userId: session.user.id,
    action: "payor_contract.created",
    entityType: "payorContract",
    entityId: contract.id,
    metadata: {
      payorName: parsed.payorName,
      cptRateCount: cptRates.length,
      multiProcedureRule: parsed.multiProcedureRule ?? null,
    },
  })

  return serialize(contract)
}

export async function updateFacilityPayorContract(id: string, input: UpdatePayorContractInput) {
  const session = await requireFacility()
  await requireCanMutate()

  const parsed = updatePayorContractSchema.parse(input)

  const data: Prisma.PayorContractUpdateInput = {}
  if (parsed.payorName !== undefined) data.payorName = parsed.payorName
  if (parsed.payorType !== undefined) data.payorType = parsed.payorType
  if (parsed.contractNumber !== undefined && parsed.contractNumber !== "")
    data.contractNumber = parsed.contractNumber
  if (parsed.status !== undefined) data.status = parsed.status
  if (parsed.implantPassthrough !== undefined)
    data.implantPassthrough = parsed.implantPassthrough
  if (parsed.implantMarkup !== undefined) data.implantMarkup = parsed.implantMarkup
  if (parsed.notes !== undefined) data.notes = parsed.notes
  if (parsed.effectiveDate !== undefined) data.effectiveDate = new Date(parsed.effectiveDate)
  if (parsed.expirationDate !== undefined) data.expirationDate = new Date(parsed.expirationDate)
  if (parsed.cptRates !== undefined) {
    data.cptRates = z.array(payorContractRateSchema).parse(parsed.cptRates) as Prisma.InputJsonValue
  }
  if (parsed.grouperRates !== undefined) {
    data.grouperRates = parsed.grouperRates as Prisma.InputJsonValue
  }
  if (parsed.multiProcedureRule !== undefined) {
    data.multiProcedureRule = multiProcedureRuleToJson(parsed.multiProcedureRule)
  }

  const { contract, previousRule, strandedPayorLinks } = await prisma.$transaction(async (tx) => {
    await lockPayorContractRow(tx, { id, facilityId: session.facility.id })
    const existing = await tx.payorContract.findUniqueOrThrow({
      where: { id, facilityId: session.facility.id },
      select: {
        id: true,
        multiProcedureRule: true,
        payorName: true,
        contractNumber: true,
        status: true,
        effectiveDate: true,
        expirationDate: true,
      },
    })
    assertPayorTermOrder(
      parsed.effectiveDate ?? existing.effectiveDate,
      parsed.expirationDate ?? existing.expirationDate,
    )
    if (parsed.payorName !== undefined || typeof data.contractNumber === "string") {
      await assertNoDuplicatePayorContract(tx, {
        facilityId: session.facility.id,
        payorName: parsed.payorName ?? existing.payorName,
        contractNumber:
          typeof data.contractNumber === "string"
            ? data.contractNumber
            : existing.contractNumber,
        excludeId: existing.id,
      })
    }
    const updated = await tx.payorContract.update({
      where: { id: existing.id, facilityId: session.facility.id },
      data,
    })
    return {
      contract: updated,
      previousRule: parseMultiProcedureRule(existing.multiProcedureRule),
      strandedPayorLinks: payorTermOrStatusChanged(existing, updated)
        ? await countStrandedPayorLinks(tx, updated)
        : null,
    }
  })

  await logAudit({
    userId: session.user.id,
    action: "payor_contract.updated",
    entityType: "payorContract",
    entityId: contract.id,
    metadata: {
      source: "facility",
      fields: Object.keys(data),
      ...(parsed.cptRates !== undefined && { cptRateCount: parsed.cptRates.length }),
      ...(parsed.multiProcedureRule !== undefined && {
        multiProcedureRule: {
          from: previousRule ? multiProcedureRuleToJson(previousRule) : null,
          to: parsed.multiProcedureRule,
        },
      }),
      ...(strandedPayorLinks && { strandedPayorLinks: { ...strandedPayorLinks } }),
    },
  })

  return serialize({ ...contract, strandedPayorLinks })
}

export async function deleteFacilityPayorContract(id: string) {
  const session = await requireFacility()
  await requireCanMutate()

  const existing = await prisma.$transaction(async (tx) => {
    await lockPayorContractRow(tx, { id, facilityId: session.facility.id })
    const found = await tx.payorContract.findUniqueOrThrow({
      where: { id, facilityId: session.facility.id },
      select: { s3Key: true },
    })
    await tx.case.updateMany({
      where: { payorContractId: id, facilityId: session.facility.id },
      data: { payorContractId: null, payorLinkSource: null },
    })
    await tx.payorContract.delete({
      where: { id, facilityId: session.facility.id },
    })
    return found
  })

  if (existing.s3Key) {
    try {
      const otherRefs = await prisma.payorContract.count({
        where: { s3Key: existing.s3Key },
      })
      if (otherRefs === 0) {
        await deleteObjectFromStorage(existing.s3Key)
      }
    } catch (err) {
      console.error("[deleteFacilityPayorContract] S3 cleanup failed", err, {
        payorContractId: id,
        key: existing.s3Key,
      })
    }
  }

  await logAudit({
    userId: session.user.id,
    action: "payor_contract.deleted",
    entityType: "payorContract",
    entityId: id,
  })
}

export async function importPayorContractRates(
  contractId: string,
  rates: { cptCode: string; description?: string; rate: number }[],
) {
  const session = await requireFacility()
  await requireCanMutate()

  const validRates = z.array(payorContractRateSchema).parse(rates)

  const result = await importPayorCptRatesAtomically(
    { id: contractId, facilityId: session.facility.id },
    validRates,
  )

  await logAudit({
    userId: session.user.id,
    action: "payor_contract.rates_imported",
    entityType: "payorContract",
    entityId: contractId,
    metadata: {
      source: "facility",
      received: rates.length,
      added: result.added,
      replaced: result.replaced,
      total: result.total,
    },
  })

  return { imported: result.imported, total: result.total }
}
