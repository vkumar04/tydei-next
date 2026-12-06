"use server"

import { unstable_rethrow } from "next/navigation"
import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import {
  contractDivisionVisibleSql,
  primaryContractOwnershipWhereVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { failAction, UserFacingError } from "@/lib/action-result"
import type { SafeResult } from "@/lib/actions/safe-result"
import { logAudit } from "@/lib/audit"
import {
  daysUntilExpiration,
  effectiveContractStatus,
  isContractInForce,
} from "@/lib/contracts/lifecycle-status"
import { setVendorRenewalStageInputSchema } from "@/lib/validators/vendor-renewal-stage"
import {
  activeVendorRenewalStageOverride,
  calendarDateKey,
  type VendorRenewalManualStage,
} from "@/lib/renewals/vendor-stages"

export async function setVendorRenewalStage(input: {
  contractId: string
  stage: VendorRenewalManualStage | null
}): Promise<SafeResult<{ stage: VendorRenewalManualStage | null }>> {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  let contractId: string | undefined
  try {
    await requireCanMutate()
    const parsed = setVendorRenewalStageInputSchema.parse(input)
    contractId = parsed.contractId
    const scope = primaryContractOwnershipWhereVendor(parsed.contractId, vendor.id, divisionIds)

    const from = await prisma.$transaction(async (tx) => {
      const visible = contractDivisionVisibleSql("ctr", vendor.id, divisionIds)
      await tx.$executeRaw`SELECT 1 FROM "contract" AS "ctr" WHERE "ctr"."id" = ${parsed.contractId} AND "ctr"."vendorId" = ${vendor.id} AND ${visible} FOR NO KEY UPDATE`
      const contract = await tx.contract.findFirst({
        where: scope,
        select: {
          id: true,
          vendorId: true,
          status: true,
          effectiveDate: true,
          expirationDate: true,
          vendorRenewalStageOverride: {
            select: { stage: true, vendorId: true, setForExpiration: true },
          },
        },
      })
      if (!contract) throw new UserFacingError("Contract not found")
      const now = new Date()
      const status = effectiveContractStatus(contract, now)
      if (status === "expired") {
        throw new UserFacingError("An expired contract cannot be moved to another renewal stage")
      }
      if (!isContractInForce(contract, now)) throw new UserFacingError("Contract not found")
      const stored = contract.vendorRenewalStageOverride
      const previous = activeVendorRenewalStageOverride({
        daysUntilExpiry: daysUntilExpiration(contract.expirationDate, now),
        status,
        vendorId: contract.vendorId,
        expirationDate: contract.expirationDate,
        renewalStageOverride: stored
          ? {
              stage: stored.stage,
              vendorId: stored.vendorId,
              setForExpiration: calendarDateKey(stored.setForExpiration) ?? "",
            }
          : null,
      })

      if (parsed.stage === null) {
        await tx.vendorRenewalStageOverride.deleteMany({
          where: { contractId: contract.id, contract: scope },
        })
      } else {
        await tx.vendorRenewalStageOverride.upsert({
          where: { contractId: contract.id },
          create: {
            contractId: contract.id,
            vendorId: contract.vendorId,
            stage: parsed.stage,
            setForExpiration: contract.expirationDate,
            setByUserId: user.id,
          },
          update: {
            vendorId: contract.vendorId,
            stage: parsed.stage,
            setForExpiration: contract.expirationDate,
            setAt: now,
            setByUserId: user.id,
          },
        })
      }
      return previous
    })

    await logAudit({
      userId: user.id,
      action: "contract.vendor_renewal_stage_set",
      entityType: "contract",
      entityId: parsed.contractId,
      metadata: { vendorId: vendor.id, from, to: parsed.stage },
    })
    return { ok: true, data: { stage: parsed.stage } }
  } catch (err) {
    unstable_rethrow(err)
    return failAction(
      "[setVendorRenewalStage]",
      err,
      "Failed to move the contract to another renewal stage",
      { vendorId: vendor.id, contractId },
    )
  }
}
