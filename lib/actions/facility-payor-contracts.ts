"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import type { CreatePayorContractInput, UpdatePayorContractInput } from "@/lib/validators/payor-contracts"
import {
  createPayorContractSchema,
  updatePayorContractSchema,
  payorContractRateSchema,
} from "@/lib/validators/payor-contracts"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { keyBelongsToTenant } from "@/lib/uploads/key-policy"
import { deleteFile as deleteObjectFromStorage } from "@/lib/storage"

export async function createFacilityPayorContract(input: CreatePayorContractInput) {
  const session = await requireFacility()
  await requireCanMutate()

  const parsed = createPayorContractSchema.parse(input)

  const contractNumber =
    parsed.contractNumber?.trim() || `${parsed.payorName} (${parsed.effectiveDate})`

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

  const contract = await prisma.payorContract.create({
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
      implantPassthrough: parsed.implantPassthrough,
      implantMarkup: parsed.implantMarkup,
      notes: parsed.notes,
      fileName: parsed.fileName,
      s3Key: parsed.s3Key,
      uploadedBy: session.user.id,
    },
  })

  await logAudit({
    userId: session.user.id,
    action: "payor_contract.created",
    entityType: "payorContract",
    entityId: contract.id,
    metadata: { payorName: parsed.payorName, cptRateCount: cptRates.length },
  })

  return serialize(contract)
}

export async function updateFacilityPayorContract(id: string, input: UpdatePayorContractInput) {
  const session = await requireFacility()
  await requireCanMutate()

  const parsed = updatePayorContractSchema.parse(input)

  const data: Record<string, unknown> = {}
  if (parsed.payorName !== undefined) data.payorName = parsed.payorName
  if (parsed.payorType !== undefined) data.payorType = parsed.payorType
  if (parsed.contractNumber !== undefined) data.contractNumber = parsed.contractNumber
  if (parsed.status !== undefined) data.status = parsed.status
  if (parsed.implantPassthrough !== undefined)
    data.implantPassthrough = parsed.implantPassthrough
  if (parsed.implantMarkup !== undefined) data.implantMarkup = parsed.implantMarkup
  if (parsed.notes !== undefined) data.notes = parsed.notes
  if (parsed.effectiveDate) data.effectiveDate = new Date(parsed.effectiveDate)
  if (parsed.expirationDate) data.expirationDate = new Date(parsed.expirationDate)
  if (parsed.cptRates) {
    const cptRates = z.array(payorContractRateSchema).parse(parsed.cptRates)
    data.cptRates = JSON.parse(JSON.stringify(cptRates))
  }
  if (parsed.grouperRates) {
    data.grouperRates = JSON.parse(JSON.stringify(parsed.grouperRates))
  }

  const contract = await prisma.payorContract.update({
    where: { id, facilityId: session.facility.id },
    data,
  })

  return serialize(contract)
}

export async function deleteFacilityPayorContract(id: string) {
  const session = await requireFacility()
  await requireCanMutate()

  const existing = await prisma.payorContract.findUniqueOrThrow({
    where: { id, facilityId: session.facility.id },
    select: { s3Key: true },
  })

  await prisma.payorContract.delete({
    where: { id, facilityId: session.facility.id },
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

  const contract = await prisma.payorContract.findUniqueOrThrow({
    where: { id: contractId, facilityId: session.facility.id },
  })

  const existingRates =
    (contract.cptRates as { cptCode: string; description?: string; rate: number }[]) ?? []

  const merged = new Map<
    string,
    { cptCode: string; description?: string; rate: number }
  >()
  for (const r of existingRates) merged.set(r.cptCode, r)
  for (const r of validRates) merged.set(r.cptCode, r)
  const mergedRates = [...merged.values()]

  await prisma.payorContract.update({
    // auth-scope-scanner-skip: contractId ownership verified above via findUniqueOrThrow({id, facilityId}) before this re-read by id.
    where: { id: contractId },
    data: { cptRates: JSON.parse(JSON.stringify(mergedRates)) },
  })

  return { imported: validRates.length, total: mergedRates.length }
}
