"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"

const setCasePayorContractSchema = z.object({
  caseId: z.string().min(1).max(64),
  payorContractId: z.string().min(1).max(64).nullable(),
})

export interface CasePayorLinkResult {
  caseId: string
  payorContractId: string | null
  payorLinkSource: "manual" | null
}

export async function setCasePayorContract(
  caseId: string,
  payorContractId: string | null,
): Promise<CasePayorLinkResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const input = setCasePayorContractSchema.parse({ caseId, payorContractId })
  const payorLinkSource = input.payorContractId ? "manual" : null

  const previous = await prisma.$transaction(async (tx) => {
    const existing = await tx.case.findFirst({
      where: { id: input.caseId, facilityId: facility.id },
      select: { id: true, payorContractId: true, payorLinkSource: true },
    })
    if (!existing) throw new Error("setCasePayorContract: case not found")

    if (input.payorContractId) {
      const contract = await tx.payorContract.findFirst({
        where: { id: input.payorContractId, facilityId: facility.id },
        select: { id: true },
      })
      if (!contract) {
        throw new Error("setCasePayorContract: payor contract not found")
      }
    }

    await tx.case.update({
      where: { id: existing.id, facilityId: facility.id },
      data: { payorContractId: input.payorContractId, payorLinkSource },
      select: { id: true },
    })
    return existing
  })

  await logAudit({
    userId: user.id,
    action: input.payorContractId
      ? "case.payor_contract_linked"
      : "case.payor_contract_unlinked",
    entityType: "case",
    entityId: input.caseId,
    metadata: {
      payorContractId: input.payorContractId,
      previousPayorContractId: previous.payorContractId,
      previousPayorLinkSource: previous.payorLinkSource,
    },
  })

  revalidatePath("/dashboard/case-costing")

  return {
    caseId: input.caseId,
    payorContractId: input.payorContractId,
    payorLinkSource,
  }
}
