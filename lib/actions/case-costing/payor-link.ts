"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { payorRateEligibleContractWhere } from "@/lib/case-costing/payor-rate-schedule"
import { lockPayorContractRow } from "@/lib/case-costing/payor-contract-writes"
import {
  payorContractTermContains,
  payorDayKey,
} from "@/lib/case-costing/payor-contract-term"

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
): Promise<SafeResult<CasePayorLinkResult>> {
  const ctx: { facilityId: string | null; caseId: string; payorContractId: string | null } = {
    facilityId: null,
    caseId,
    payorContractId,
  }
  return toSafeResult("setCasePayorContract", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()
    return linkCase(facility.id, user.id, caseId, payorContractId)
  })
}

async function linkCase(
  facilityId: string,
  userId: string,
  caseId: string,
  payorContractId: string | null,
): Promise<CasePayorLinkResult> {
  const input = setCasePayorContractSchema.parse({ caseId, payorContractId })
  const payorLinkSource = input.payorContractId ? "manual" : null

  const previous = await prisma.$transaction(async (tx) => {
    if (input.payorContractId) {
      await lockPayorContractRow(tx, {
        id: input.payorContractId,
        facilityId,
      })
    }
    const existing = await tx.case.findFirst({
      where: { id: input.caseId, facilityId: facilityId },
      select: {
        id: true,
        dateOfSurgery: true,
        payorContractId: true,
        payorLinkSource: true,
      },
    })
    if (!existing) throw new Error("Could not link the case: case not found.")

    if (input.payorContractId) {
      const contract = await tx.payorContract.findFirst({
        where: payorRateEligibleContractWhere(facilityId, input.payorContractId),
        select: { id: true, effectiveDate: true, expirationDate: true },
      })
      if (!contract) {
        throw new Error(
          "Could not link the case: payor contract not found or not rate-eligible. Only active and expired contracts price cases.",
        )
      }
      if (!payorContractTermContains(contract, existing.dateOfSurgery)) {
        throw new Error(
          `Could not link the case: its surgery date ${payorDayKey(existing.dateOfSurgery)} is outside the contract's term (${payorDayKey(contract.effectiveDate)} to ${payorDayKey(contract.expirationDate)}).`,
        )
      }
    }

    await tx.case.update({
      where: { id: existing.id, facilityId: facilityId },
      data: { payorContractId: input.payorContractId, payorLinkSource },
      select: { id: true },
    })
    return existing
  })

  await logAudit({
    userId: userId,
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
