"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { assertFacilitiesLinkableByCaller } from "@/lib/contracts/health-system-facilities"
import {
  updateContractSchema,
  type UpdateContractInput,
} from "@/lib/validators/contracts"
import { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { humanizeActionError } from "@/lib/actions/safe-result"
import { logAudit } from "@/lib/audit"
import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"
import {
  invalidateContractAnalytics,
  invalidateFacilitiesAnalytics,
  invalidateVendorAnalytics,
} from "@/lib/actions/analytics/_cache"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import { rematchVendorCogForVendors } from "@/lib/cog/vendor-cog-recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { recomputeCaseSupplyContractStatus } from "@/lib/case-costing/recompute-supply"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import {
  assertTieInCapitalLinkForFacility,
  capitalChangeStrandsTieInLinks,
  lockContractRows,
  recheckTieInCapitalLinkInTransaction,
  type ContractRowLock,
  TieInLinkError,
  unlinkIncomingTieInLinks,
} from "@/lib/contracts/tie-in-capital-link"
import { assertCategoryIdsAssignable } from "@/lib/categories/category-scope"
import { contractParticipatingFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { normalizeContractNumber } from "@/lib/contracts/contract-number"
import { statusAfterExpirationChange } from "@/lib/contracts/lifecycle-status"

const ACCRUAL_RELEVANT_SELECT = {
  id: true,
  status: true,
  effectiveDate: true,
  expirationDate: true,
  vendorId: true,
  additionalVendorIds: true,
  contractType: true,
  productCategoryId: true,
  complianceRate: true,
  currentMarketShare: true,
  marketShareCommitment: true,
  marketShareCommitmentByCategory: true,
  amortizationShape: true,
  facilityId: true,
  contractFacilities: { select: { facilityId: true } },
  contractCategories: { select: { productCategoryId: true } },
} as const satisfies Prisma.ContractSelect

type AccrualRelevantSnapshot = Prisma.ContractGetPayload<{
  select: typeof ACCRUAL_RELEVANT_SELECT
}>

function sortedIds(ids: readonly string[] | undefined): string[] {
  return [...(ids ?? [])].sort()
}

function sameStoredMetric(
  next: number | null | undefined,
  stored: { toString(): string } | null,
): boolean {
  if (next == null || stored == null) return next == null && stored == null
  return Math.abs(Number(next) - Number(stored.toString())) < 0.005
}

function accrualRelevanceKey(c: AccrualRelevantSnapshot): string {
  return JSON.stringify([
    c.status,
    c.effectiveDate,
    c.expirationDate,
    c.vendorId,
    sortedIds(c.additionalVendorIds),
    c.contractType,
    c.productCategoryId,
    c.complianceRate,
    c.currentMarketShare,
    c.marketShareCommitment,
    c.marketShareCommitmentByCategory,
    c.amortizationShape,
    c.facilityId,
    sortedIds(c.contractFacilities?.map((f) => f.facilityId)),
    sortedIds(c.contractCategories?.map((cc) => cc.productCategoryId)),
  ])
}

export async function updateContract(id: string, input: UpdateContractInput) {
  try {
    return await _updateContractImpl(id, input)
  } catch (err) {
    console.error("[updateContract]", err, { contractId: id })
    throw err
  }
}

export async function updateContractSafe(
  id: string,
  input: UpdateContractInput,
): Promise<
  | { ok: true; contract: Awaited<ReturnType<typeof _updateContractImpl>> }
  | { ok: false; error: string; code?: string }
> {
  let facilityId: string | null = null
  try {
    const session = await requireFacility()
    facilityId = session.facility.id
    const contract = await _updateContractImpl(id, input, session)
    return { ok: true, contract }
  } catch (err) {
    unstable_rethrow(err)
    console.error("[updateContractSafe]", err, { contractId: id, facilityId })
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: unknown }).code ?? "") || undefined
        : undefined
    return { ok: false, error: humanizeActionError(err, "updateContract"), code }
  }
}

async function _updateContractImpl(
  id: string,
  input: UpdateContractInput,
  facilitySession?: Awaited<ReturnType<typeof requireFacility>>,
) {
  const session = facilitySession ?? (await requireFacility())
  const { facility } = session
  await requireCanMutate()
  const data = updateContractSchema.parse(input)

  const existing = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(id, facility.id),
    select: ACCRUAL_RELEVANT_SELECT,
  })
  await assertFacilitiesLinkableByCaller(
    facility,
    [...(data.facilityIds ?? []), ...(data.additionalFacilityIds ?? [])],
    contractParticipatingFacilityIds(existing),
  )

  await assertCategoryIdsAssignable(
    prisma,
    [data.productCategoryId, ...(data.categoryIds ?? [])],
    existing.facilityId ?? facility.id,
    [
      existing.productCategoryId,
      ...(existing.contractCategories ?? []).map((cc) => cc.productCategoryId),
    ],
  )

  const storedLink = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(id, facility.id),
    select: { vendorId: true, facilityId: true, tieInCapitalContractId: true },
  })
  const linkChanged =
    data.tieInCapitalContractId !== undefined &&
    data.tieInCapitalContractId !== storedLink.tieInCapitalContractId
  const vendorChanged = data.vendorId !== undefined && data.vendorId !== storedLink.vendorId
  let nextTieInLink: string | null | undefined
  let tieInLinkCleared = false
  if (linkChanged && data.tieInCapitalContractId) {
    nextTieInLink = await assertTieInCapitalLinkForFacility(prisma, {
      targetContractId: data.tieInCapitalContractId,
      facilityId: facility.id,
      vendorId: data.vendorId ?? storedLink.vendorId,
      contractId: id,
      ownerFacilityId: storedLink.facilityId,
    })
  } else if (linkChanged) {
    nextTieInLink = null
  } else if (vendorChanged && storedLink.tieInCapitalContractId) {
    const stillValid = await assertTieInCapitalLinkForFacility(prisma, {
      targetContractId: storedLink.tieInCapitalContractId,
      facilityId: storedLink.facilityId ?? facility.id,
      vendorId: data.vendorId ?? storedLink.vendorId,
      contractId: id,
    }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof TieInLinkError) return false
        throw err
      },
    )
    if (!stillValid) {
      nextTieInLink = null
      tieInLinkCleared = true
    }
  }

  const strandsIncomingLinks = capitalChangeStrandsTieInLinks(
    { contractType: existing.contractType, vendorId: existing.vendorId },
    { contractType: data.contractType, vendorId: data.vendorId },
  )

  const updateData: Prisma.ContractUpdateInput = {}
  if (nextTieInLink !== undefined) {
    updateData.tieInCapitalContractId = nextTieInLink
  }

  if (data.name !== undefined) updateData.name = data.name
  if (data.contractNumber !== undefined) {
    updateData.contractNumber = normalizeContractNumber(data.contractNumber, id)
  }
  if (data.vendorId !== undefined) updateData.vendor = { connect: { id: data.vendorId } }
  if (data.productCategoryId !== undefined) updateData.productCategory = { connect: { id: data.productCategoryId } }
  if (data.contractType !== undefined) updateData.contractType = data.contractType
  if (data.status !== undefined) updateData.status = data.status
  if (data.effectiveDate !== undefined) updateData.effectiveDate = new Date(data.effectiveDate)
  if (data.expirationDate !== undefined)
    updateData.expirationDate = data.expirationDate
      ? new Date(data.expirationDate)
      : new Date(Date.UTC(9999, 11, 31))
  const derivedStatus = statusAfterExpirationChange({
    storedStatus: existing.status,
    requestedStatus: data.status,
    previousExpiration: existing.expirationDate,
    nextExpiration: updateData.expirationDate instanceof Date ? updateData.expirationDate : undefined,
  })
  if (derivedStatus) updateData.status = derivedStatus
  if (data.autoRenewal !== undefined) updateData.autoRenewal = data.autoRenewal
  if (data.terminationNoticeDays !== undefined) updateData.terminationNoticeDays = data.terminationNoticeDays
  if (data.totalValue !== undefined) updateData.totalValue = data.totalValue
  if (data.annualValue !== undefined) updateData.annualValue = data.annualValue
  if (data.description !== undefined) updateData.description = data.description
  if (data.notes !== undefined) updateData.notes = data.notes
  if (data.gpoAffiliation !== undefined) updateData.gpoAffiliation = data.gpoAffiliation
  if (data.performancePeriod !== undefined) updateData.performancePeriod = data.performancePeriod
  if (data.rebatePayPeriod !== undefined) updateData.rebatePayPeriod = data.rebatePayPeriod
  if (data.isMultiFacility !== undefined) updateData.isMultiFacility = data.isMultiFacility
  if (data.isGrouped !== undefined) updateData.isGrouped = data.isGrouped
  if (data.additionalVendorIds !== undefined)
    updateData.additionalVendorIds = data.additionalVendorIds

  if (data.amortizationShape !== undefined)
    updateData.amortizationShape = data.amortizationShape
  if (
    data.complianceRate !== undefined &&
    !sameStoredMetric(data.complianceRate, existing.complianceRate)
  )
    updateData.complianceRate = data.complianceRate
  if (
    data.currentMarketShare !== undefined &&
    !sameStoredMetric(data.currentMarketShare, existing.currentMarketShare)
  )
    updateData.currentMarketShare = data.currentMarketShare
  if (data.marketShareCommitment !== undefined)
    updateData.marketShareCommitment = data.marketShareCommitment
  if (data.marketShareCommitmentByCategory !== undefined)
    updateData.marketShareCommitmentByCategory =
      data.marketShareCommitmentByCategory === null
        ? Prisma.JsonNull
        : (data.marketShareCommitmentByCategory as Prisma.InputJsonValue)

  const { contract, unlinkedIds } = await prisma.$transaction(async (tx) => {
    const linkTarget = typeof nextTieInLink === "string" ? nextTieInLink : null
    const rowLocks: ContractRowLock[] = linkTarget
      ? [
          { id, mode: "update" },
          { id: linkTarget, mode: "share" },
        ]
      : []
    let unlinked: string[] = []
    if (strandsIncomingLinks) unlinked = await unlinkIncomingTieInLinks(tx, id, rowLocks)
    else await lockContractRows(tx, rowLocks)
    if (linkTarget) {
      const current = await tx.contract.findUniqueOrThrow({
        where: contractOwnershipWhere(id, facility.id),
        select: { vendorId: true, facilityId: true, tieInCapitalContractId: true },
      })
      await recheckTieInCapitalLinkInTransaction(tx, {
        targetContractId: linkTarget,
        facilityId: facility.id,
        vendorId: data.vendorId ?? current.vendorId,
        contractId: id,
        ownerFacilityId: current.facilityId,
      })
    }

    if (data.facilityIds !== undefined) {
      await tx.contractFacility.deleteMany({ where: { contractId: id } })
      if (data.facilityIds.length > 0) {
        updateData.isMultiFacility = true
        await tx.contractFacility.createMany({
          data: data.facilityIds.map((fId) => ({ contractId: id, facilityId: fId })),
        })
      } else if (!data.additionalFacilityIds?.length && data.isMultiFacility !== true) {
        updateData.isMultiFacility = false
      }
    }

    if (data.additionalFacilityIds?.length) {
      await tx.contractFacility.createMany({
        data: data.additionalFacilityIds.map((fid) => ({
          contractId: id,
          facilityId: fid,
        })),
        skipDuplicates: true,
      })
    }

    if (data.categoryIds !== undefined) {
      await tx.contractProductCategory.deleteMany({ where: { contractId: id } })
      if (data.categoryIds.length > 0) {
        updateData.productCategory = { connect: { id: data.categoryIds[0] } }
        await tx.contractProductCategory.createMany({
          data: data.categoryIds.map((cId) => ({ contractId: id, productCategoryId: cId })),
        })
      }
    }

    const updated = await tx.contract.update({
      where: { id },
      data: updateData,
    })

    if (data.vendorId !== undefined) {
      await tx.vendorRenewalStageOverride.deleteMany({
        where: { contractId: updated.id, vendorId: { not: updated.vendorId } },
      })
    }

    if (data.amortizationShape === "symmetrical") {
      await tx.contractAmortizationSchedule.deleteMany({
        where: { contractId: id },
      })
    }

    return { contract: updated, unlinkedIds: unlinked }
  })

  await logAudit({
    userId: session.user.id,
    action: "contract.updated",
    entityType: "contract",
    entityId: id,
    metadata: {
      updatedFields: Object.keys(updateData),
      ...(nextTieInLink !== undefined &&
        (nextTieInLink === null
          ? {
              tieInCapitalLinkCleared: {
                from: storedLink.tieInCapitalContractId,
                to: null,
                reason: tieInLinkCleared ? "vendor_changed" : "cleared",
              },
            }
          : {
              tieInCapitalLinkChanged: {
                from: storedLink.tieInCapitalContractId,
                to: nextTieInLink,
              },
            })),
      ...(unlinkedIds.length > 0 && {
        incomingTieInLinksCleared: {
          count: unlinkedIds.length,
          contractIds: unlinkedIds,
          reason:
            data.vendorId !== undefined && data.vendorId !== existing.vendorId
              ? "capital_vendor_changed"
              : "capital_type_changed",
        },
      }),
    },
  })

  const after = await prisma.contract.findUnique({
    where: { id },
    select: ACCRUAL_RELEVANT_SELECT,
  })
  const accrualRelevant =
    after === null || accrualRelevanceKey(after) !== accrualRelevanceKey(existing)

  let recomputeFailures: { step: string; reason: string }[] = []
  const participatingFacilityIds = new Set<string>([
    ...contractParticipatingFacilityIds(existing),
    ...(after ? contractParticipatingFacilityIds(after) : []),
  ])
  if (accrualRelevant) {
    const vendorsToRecompute = new Set<string>(
      [existing.vendorId, contract.vendorId].filter((v): v is string => !!v),
    )
    for (const v of existing.additionalVendorIds ?? []) vendorsToRecompute.add(v)
    for (const v of contract.additionalVendorIds ?? []) vendorsToRecompute.add(v)

    const facilityIds = new Set<string>()
    for (const snapshot of [existing, after]) {
      if (!snapshot) continue
      if (snapshot.facilityId) facilityIds.add(snapshot.facilityId)
      for (const cf of snapshot.contractFacilities ?? []) facilityIds.add(cf.facilityId)
    }
    if (facilityIds.size === 0) facilityIds.add(facility.id)

    for (const vendorId of vendorsToRecompute) {
      for (const facilityId of facilityIds) {
        await recomputeMatchStatusesForVendor(prisma, {
          vendorId,
          facilityId,
        })
      }
    }
    const vendorCogFailures = await rematchVendorCogForVendors(vendorsToRecompute, {
      action: "updateContract",
      contractId: id,
    })
    const accrualReport = await recomputeAccrualsAfterCogChange(
      [...facilityIds],
      vendorsToRecompute,
      { includeContractIds: [id] },
    )
    recomputeFailures = [...vendorCogFailures, ...accrualRecomputeWarnings(accrualReport)]

    for (const facilityId of facilityIds) {
      try {
        await recomputeCaseSupplyContractStatus(prisma, facilityId)
      } catch (err) {
        console.warn(
          `[updateContract] recomputeCaseSupplyContractStatus(${facilityId}) failed:`,
          err,
        )
      }
    }
  }

  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  revalidatePath(`/dashboard/contracts/${id}`)
  revalidatePath("/dashboard")
  await invalidateContractAnalytics(id)
  for (const unlinkedId of unlinkedIds) {
    revalidatePath(`/dashboard/contracts/${unlinkedId}`)
    await invalidateContractAnalytics(unlinkedId)
  }
  await invalidateVendorAnalytics(contract.vendorId)
  await invalidateFacilitiesAnalytics([contract.facilityId, ...participatingFacilityIds])

  return {
    ...serialize(contract),
    recomputeFailures,
    tieInCapitalLinkCleared: tieInLinkCleared,
    tieInLinksUnlinked: unlinkedIds.length,
  }
}
