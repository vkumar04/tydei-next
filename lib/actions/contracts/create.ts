"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { assertFacilitiesLinkableByCaller } from "@/lib/contracts/health-system-facilities"
import {
  createContractSchema,
  type CreateContractInput,
} from "@/lib/validators/contracts"
import { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { revalidatePath } from "next/cache"
import {
  invalidateContractAnalytics,
  invalidateFacilitiesAnalytics,
  invalidateVendorAnalytics,
} from "@/lib/actions/analytics/_cache"
import { idempotencyGet, idempotencyPut } from "@/lib/idempotency"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import { rematchVendorCogForVendors } from "@/lib/cog/vendor-cog-recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { recomputeCaseSupplyContractStatus } from "@/lib/case-costing/recompute-supply"
import {
  termFormSchemaWithTierCheck,
  type TermFormValues,
} from "@/lib/validators/contract-terms"
import { resolveCategoryIdsToNames } from "@/lib/contracts/resolve-category-names"
import { assertCategoryIdsAssignable } from "@/lib/categories/category-scope"
import { normalizeScopedItemNumbers } from "@/lib/contracts/normalize-scoped-item-numbers"
import { humanizeCreateContractError } from "@/lib/contracts/humanize-create-contract-error"
import {
  assertTieInCapitalLinkForFacility,
  recheckTieInCapitalLinkInTransaction,
} from "@/lib/contracts/tie-in-capital-link"
import { normalizeContractNumber } from "@/lib/contracts/contract-number"

export async function createContract(
  input: CreateContractInput & { terms?: TermFormValues[] },
) {
  try {
    return await _createContractImpl(input)
  } catch (err) {
    console.error("[createContract]", err, {
      name: input.name,
      vendorId: input.vendorId,
      contractType: input.contractType,
      termCount: Array.isArray(input.terms) ? input.terms.length : 0,
    })
    throw new Error(humanizeCreateContractError(err))
  }
}

export async function createContractSafe(
  input: CreateContractInput & { terms?: TermFormValues[] },
): Promise<
  | { ok: true; contract: Awaited<ReturnType<typeof _createContractImpl>> }
  | { ok: false; error: string; code?: string }
> {
  try {
    const contract = await _createContractImpl(input)
    return { ok: true, contract }
  } catch (err) {
    console.error("[createContractSafe]", err, {
      name: input.name,
      vendorId: input.vendorId,
      contractType: input.contractType,
      termCount: Array.isArray(input.terms) ? input.terms.length : 0,
    })
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: unknown }).code ?? "")
        : undefined
    return { ok: false, error: humanizeCreateContractError(err), code }
  }
}

async function _createContractImpl(
  input: CreateContractInput & { terms?: TermFormValues[] },
) {
  const session = await requireFacility()
  await requireCanMutate()
  const data = createContractSchema.parse(input)
  await assertFacilitiesLinkableByCaller(session.facility, [
    ...(data.facilityIds ?? []),
    ...(data.additionalFacilityIds ?? []),
  ])
  const dataTerms: TermFormValues[] = Array.isArray(input.terms)
    ? input.terms.map((t) => termFormSchemaWithTierCheck.parse(t))
    : []

  const CREATE_DEDUPE_WINDOW_MS = 180_000

  type CachedContract = Awaited<ReturnType<typeof prisma.contract.create>> & {
    recomputeFailures: { step: string; reason: string }[]
  }
  const idempotencyScope = `create-contract:${session.user.id}:${session.facility.id}`
  if (data.idempotencyKey) {
    const cached = idempotencyGet<CachedContract>(
      idempotencyScope,
      data.idempotencyKey,
    )
    if (cached) return cached
  }

  const recentDup = await prisma.contract.findFirst({
    where: {
      facilityId: session.facility.id,
      vendorId: data.vendorId,
      name: data.name,
      effectiveDate: new Date(data.effectiveDate),
      createdAt: { gte: new Date(Date.now() - CREATE_DEDUPE_WINDOW_MS) },
    },
  })
  if (recentDup) {
    const replay = { ...serialize(recentDup), recomputeFailures: [] }
    if (data.idempotencyKey) {
      idempotencyPut(
        idempotencyScope,
        data.idempotencyKey,
        replay,
        CREATE_DEDUPE_WINDOW_MS,
      )
    }
    return replay
  }

  await assertCategoryIdsAssignable(
    prisma,
    [data.productCategoryId, ...data.categoryIds],
    session.facility.id,
  )

  const tieInCapitalContractId = data.tieInCapitalContractId
    ? await assertTieInCapitalLinkForFacility(prisma, {
        targetContractId: data.tieInCapitalContractId,
        facilityId: session.facility.id,
        vendorId: data.vendorId,
      })
    : null

  const resolvedCategoryNamesByTerm = new Map<number, string[]>()
  for (let i = 0; i < dataTerms.length; i++) {
    const ids = dataTerms[i].scopedCategoryIds
    if (ids && ids.length > 0) {
      resolvedCategoryNamesByTerm.set(
        i,
        await resolveCategoryIdsToNames(ids, session.facility.id),
      )
    }
  }

  const contract = await prisma.$transaction(async (tx) => {
    if (tieInCapitalContractId) {
      await recheckTieInCapitalLinkInTransaction(tx, {
        targetContractId: tieInCapitalContractId,
        facilityId: session.facility.id,
        vendorId: data.vendorId,
      })
    }
    const created = await tx.contract.create({
    data: {
      name: data.name,
      contractNumber: normalizeContractNumber(data.contractNumber),
      vendorId: data.vendorId,
      facilityId: session.facility.id,
      productCategoryId: data.productCategoryId,
      contractType: data.contractType,
      status: data.status,
      effectiveDate: new Date(data.effectiveDate),
      expirationDate: data.expirationDate
        ? new Date(data.expirationDate)
        : new Date(Date.UTC(9999, 11, 31)),
      autoRenewal: data.autoRenewal,
      terminationNoticeDays: data.terminationNoticeDays,
      totalValue: data.totalValue,
      annualValue: data.annualValue,
      description: data.description,
      notes: data.notes,
      gpoAffiliation: data.gpoAffiliation,
      performancePeriod: data.performancePeriod,
      rebatePayPeriod: data.rebatePayPeriod,
      isMultiFacility: data.isMultiFacility,
      isGrouped: data.isGrouped ?? false,
      additionalVendorIds: data.additionalVendorIds ?? [],
      tieInCapitalContractId,
      ...(data.amortizationShape != null && {
        amortizationShape: data.amortizationShape,
      }),
      ...(data.complianceRate != null && { complianceRate: data.complianceRate }),
      ...(data.currentMarketShare != null && {
        currentMarketShare: data.currentMarketShare,
      }),
      ...(data.marketShareCommitment != null && {
        marketShareCommitment: data.marketShareCommitment,
      }),
      ...(data.marketShareCommitmentByCategory !== undefined && {
        marketShareCommitmentByCategory:
          data.marketShareCommitmentByCategory === null
            ? Prisma.JsonNull
            : (data.marketShareCommitmentByCategory as Prisma.InputJsonValue),
      }),
      createdById: session.user.id,
      ...(data.facilityIds.length > 0 && {
        isMultiFacility: true,
        contractFacilities: {
          create: data.facilityIds.map((fId) => ({ facilityId: fId })),
        },
      }),
      ...(data.categoryIds.length > 0 && {
        contractCategories: {
          create: data.categoryIds.map((cId) => ({ productCategoryId: cId })),
        },
      }),
    },
  })

  if (dataTerms.length > 0) {
    for (let termIdx = 0; termIdx < dataTerms.length; termIdx++) {
      const formTerm = dataTerms[termIdx]
      const {
        tiers,
        scopedItemNumbers,
        scopedCategoryId: _scopedCategoryId,
        scopedCategoryIds: _scopedCategoryIds,
        customAmortizationRows: _customAmortizationRows,
        capitalCost: _termCapitalCost,
        interestRate: _termInterestRate,
        termMonths: _termMonths,
        downPayment: _termDownPayment,
        paymentCadence: _termPaymentCadence,
        amortizationShape: _termAmortizationShape,
        id: _termId,
        ...termData
      } = formTerm
      void _scopedCategoryId
      void _customAmortizationRows
      void _termCapitalCost
      void _termInterestRate
      void _termMonths
      void _termDownPayment
      void _termPaymentCadence
      void _termAmortizationShape
      void _termId

      const EVERGREEN = new Date(Date.UTC(9999, 11, 31))
      const resolvedCategoryNames = resolvedCategoryNamesByTerm.get(termIdx)
      const termCreateData: Prisma.ContractTermCreateInput = {
        ...termData,
        effectiveStart: termData.effectiveStart
          ? new Date(termData.effectiveStart)
          : new Date(Date.UTC(1970, 0, 1)),
        effectiveEnd: termData.effectiveEnd
          ? new Date(termData.effectiveEnd)
          : EVERGREEN,
        contract: { connect: { id: created.id } },
        ...(resolvedCategoryNames && resolvedCategoryNames.length > 0 && {
          categories: resolvedCategoryNames,
        }),
        ...(tiers.length > 0 && {
          tiers: {
            create: tiers.map((tier) => ({
              tierNumber: tier.tierNumber,
              spendMin: tier.spendMin,
              spendMax: tier.spendMax,
              volumeMin: tier.volumeMin,
              volumeMax: tier.volumeMax,
              marketShareMin: tier.marketShareMin,
              marketShareMax: tier.marketShareMax,
              rebateType: tier.rebateType,
              rebateValue: tier.rebateValue,
            })),
          },
        }),
      }
      const createdTerm = await tx.contractTerm.create({
        data: termCreateData,
      })

      const normalizedScopedItemNumbers =
        normalizeScopedItemNumbers(scopedItemNumbers)
      if (normalizedScopedItemNumbers.length > 0) {
        await tx.contractTermProduct.createMany({
          data: normalizedScopedItemNumbers.map((vendorItemNo) => ({
            termId: createdTerm.id,
            vendorItemNo,
          })),
          skipDuplicates: true,
        })
      }
    }
  }

  if (data.additionalFacilityIds?.length) {
    await tx.contractFacility.createMany({
      data: data.additionalFacilityIds.map((fid) => ({
        contractId: created.id,
        facilityId: fid,
      })),
      skipDuplicates: true,
    })
  }

    return created
  })

  await logAudit({
    userId: session.user.id,
    action: "contract.created",
    entityType: "contract",
    entityId: contract.id,
    metadata: { name: data.name, vendorId: data.vendorId },
  })

  const facilityIds = new Set<string>()
  if (contract.facilityId) facilityIds.add(contract.facilityId)
  for (const fId of data.facilityIds) facilityIds.add(fId)
  for (const fId of data.additionalFacilityIds ?? []) facilityIds.add(fId)
  const vendorIds = new Set<string>([data.vendorId])
  for (const v of data.additionalVendorIds ?? []) vendorIds.add(v)
  for (const facilityId of facilityIds) {
    for (const vendorId of vendorIds) {
      await recomputeMatchStatusesForVendor(prisma, { vendorId, facilityId })
    }
  }
  const vendorCogFailures = await rematchVendorCogForVendors(vendorIds, {
    action: "createContract",
    contractId: contract.id,
  })
  const accrualReport = await recomputeAccrualsAfterCogChange([...facilityIds], vendorIds, {
    includeContractIds: dataTerms.length > 0 ? [contract.id] : [],
  })
  for (const facilityId of facilityIds) {
    try {
      await recomputeCaseSupplyContractStatus(prisma, facilityId)
    } catch (err) {
      console.warn(
        `[createContract] recomputeCaseSupplyContractStatus(${facilityId}) failed:`,
        err,
      )
    }
  }

  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard")
  await invalidateFacilitiesAnalytics(facilityIds)
  await invalidateContractAnalytics(contract.id)
  await invalidateVendorAnalytics(contract.vendorId)

  const result = {
    ...serialize(contract),
    recomputeFailures: [...vendorCogFailures, ...accrualRecomputeWarnings(accrualReport)],
  }

  if (data.idempotencyKey) {
    idempotencyPut(
      idempotencyScope,
      data.idempotencyKey,
      result,
      CREATE_DEDUPE_WINDOW_MS,
    )
  }

  return result
}
