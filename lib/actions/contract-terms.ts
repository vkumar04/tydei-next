"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere, contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  createTermSchemaWithTierCheck,
  updateTermSchema,
  tierInputSchema,
  refineTierOrdering,
  type CreateTermInput,
  type UpdateTermInput,
  type TierInput,
} from "@/lib/validators/contract-terms"
import { z } from "zod"
import { serialize } from "@/lib/serialize"
import { recomputeAccrualForContract } from "@/lib/actions/contracts/recompute-accrual"
import { resolveTermScopeCategories } from "@/lib/contracts/resolve-category-names"
import { normalizeScopedItemNumbers } from "@/lib/contracts/normalize-scoped-item-numbers"
import { logAudit } from "@/lib/audit"
import { missingCategoryScopeTerms } from "@/lib/contracts/term-scope-check"
import { supportsRebateMethodChoice } from "@/lib/contracts/rebate-method-support"
import {
  changedTermFields,
  TERM_DELETED_AUDIT_ACTION,
  termAuditSnapshot,
  tierAuditSnapshot,
} from "@/lib/contracts/term-audit"

async function auditTermChange(
  userId: string,
  action: string,
  termId: string,
  build: () => Record<string, unknown> | null,
): Promise<void> {
  try {
    const metadata = build()
    if (metadata === null) return
    await logAudit({
      userId,
      action,
      entityType: "contractTerm",
      entityId: termId,
      metadata: JSON.parse(JSON.stringify(metadata)),
    })
  } catch (err) {
    console.error(`[contract-terms] audit ${action} failed`, err, { termId })
  }
}

async function loadTermForAudit(termId: string, facilityId: string) {
  try {
    return await prisma.contractTerm.findFirst({
      where: { id: termId, contract: contractsOwnedByFacility(facilityId) },
      include: {
        tiers: { orderBy: { tierNumber: "asc" } },
        products: { select: { vendorItemNo: true } },
      },
    })
  } catch (err) {
    console.error("[contract-terms] audit snapshot read failed", err, { termId })
    return null
  }
}

const TERM_AUDIT_INCLUDE = {
  tiers: { orderBy: { tierNumber: "asc" as const } },
  products: { select: { vendorItemNo: true } },
}

async function recomputeAccrualSafe(contractId: string): Promise<void> {
  try {
    await recomputeAccrualForContract(contractId)
  } catch (err) {
    console.warn(
      `[contract-terms] recomputeAccrualForContract(${contractId}) failed:`,
      err,
    )
  }
}

interface TermWriteOptions {
  skipRecompute?: boolean
}

export async function getContractTerms(contractId: string) {
  const { facility } = await requireFacility()
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })

  const terms = await prisma.contractTerm.findMany({
    where: { contractId },
    include: {
      tiers: { orderBy: { tierNumber: "asc" } },
      products: { select: { vendorItemNo: true } },
    },
    orderBy: { createdAt: "asc" },
  })
  return serialize(terms)
}

export async function createContractTerm(
  input: CreateTermInput,
  options?: TermWriteOptions,
) {
  try {
    return await _createContractTermImpl(input, options)
  } catch (err) {
    console.error("[createContractTerm]", err, { contractId: input.contractId })
    throw err
  }
}

async function _createContractTermImpl(
  input: CreateTermInput,
  options?: TermWriteOptions,
) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const owningContract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true, facilityId: true },
  })
  const data = createTermSchemaWithTierCheck.parse(input)

  const {
    tiers,
    scopedItemNumbers,
    scopedCategoryId: _scopedCategoryId,
    scopedCategoryIds,
    customAmortizationRows: _customAmortizationRows,
    capitalCost: _capitalCost,
    interestRate: _interestRate,
    termMonths: _termMonths,
    downPayment: _downPayment,
    paymentCadence: _paymentCadence,
    amortizationShape: _amortizationShape,
    ...termData
  } = data
  void _scopedCategoryId
  void _customAmortizationRows
  void _capitalCost
  void _interestRate
  void _termMonths
  void _downPayment
  void _paymentCadence
  void _amortizationShape

  const termDataWithCategories: typeof termData & {
    categories?: string[]
  } = { ...termData }
  if (scopedCategoryIds && scopedCategoryIds.length > 0) {
    termDataWithCategories.categories = await resolveTermScopeCategories(
      scopedCategoryIds,
      owningContract.facilityId ?? facility.id,
    )
  }

  const EVERGREEN = new Date(Date.UTC(9999, 11, 31))
  const normalizedScopedItemNumbers = normalizeScopedItemNumbers(
    scopedItemNumbers,
  )
  const term = await prisma.$transaction(async (tx) => {
    const created = await tx.contractTerm.create({
    data: {
      ...termDataWithCategories,
      effectiveStart: termData.effectiveStart
        ? new Date(termData.effectiveStart)
        : new Date(Date.UTC(1970, 0, 1)),
      effectiveEnd: termData.effectiveEnd
        ? new Date(termData.effectiveEnd)
        : EVERGREEN,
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
    },
    include: { tiers: { orderBy: { tierNumber: "asc" } } },
    })
    if (normalizedScopedItemNumbers.length > 0) {
      await tx.contractTermProduct.createMany({
        data: normalizedScopedItemNumbers.map((vendorItemNo) => ({
          termId: created.id,
          vendorItemNo,
        })),
        skipDuplicates: true,
      })
    }
    return created
  })

  await auditTermChange(user.id, "contract_term.created", term.id, () => ({
    contractId: term.contractId,
    before: null,
    after: termAuditSnapshot({
      ...term,
      products: normalizedScopedItemNumbers.map((vendorItemNo) => ({ vendorItemNo })),
    }),
  }))

  if (!options?.skipRecompute) await recomputeAccrualSafe(data.contractId)

  return serialize(term)
}

export async function updateContractTerm(
  id: string,
  input: UpdateTermInput,
  options?: TermWriteOptions,
) {
  try {
    return await _updateContractTermImpl(id, input, options)
  } catch (err) {
    console.error("[updateContractTerm]", err, { termId: id })
    throw err
  }
}

async function _updateContractTermImpl(
  id: string,
  input: UpdateTermInput,
  options?: TermWriteOptions,
) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const ownerLookup = await prisma.contractTerm.findUniqueOrThrow({
    where: { id, contract: contractsOwnedByFacility(facility.id) },
    include: TERM_AUDIT_INCLUDE,
  })
  const owningContract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(ownerLookup.contractId, facility.id),
    select: { id: true, facilityId: true },
  })
  const parsed = updateTermSchema.parse(input)
  const provided = new Set(
    Object.entries(input)
      .filter(([, v]) => v !== undefined)
      .map(([k]) => k),
  )
  const data = Object.fromEntries(
    Object.entries(parsed).filter(([k]) => provided.has(k)),
  ) as UpdateTermInput
  if (data.tiers !== undefined) {
    const result = z.object({}).superRefine((_, ctx) => {
      refineTierOrdering(data.tiers ?? [], ctx)
    }).safeParse({})
    if (!result.success) {
      throw new z.ZodError(result.error.issues)
    }
  }

  const {
    tiers: _tiers,
    scopedItemNumbers,
    scopedCategoryId: _scopedCategoryId,
    scopedCategoryIds,
    customAmortizationRows: _customAmortizationRows,
    capitalCost: _capitalCost,
    interestRate: _interestRate,
    termMonths: _termMonths,
    downPayment: _downPayment,
    paymentCadence: _paymentCadence,
    amortizationShape: _amortizationShape,
    ...termData
  } = data
  void _tiers
  void _scopedCategoryId
  void _customAmortizationRows
  void _capitalCost
  void _interestRate
  void _termMonths
  void _downPayment
  void _paymentCadence
  void _amortizationShape

  const updateData: Record<string, unknown> = { ...termData }
  if (termData.effectiveStart !== undefined) {
    updateData.effectiveStart = termData.effectiveStart
      ? new Date(termData.effectiveStart)
      : new Date(Date.UTC(1970, 0, 1))
  }
  if (termData.effectiveEnd !== undefined) {
    updateData.effectiveEnd = termData.effectiveEnd
      ? new Date(termData.effectiveEnd)
      : new Date(Date.UTC(9999, 11, 31))
  }
  if (scopedCategoryIds !== undefined) {
    updateData.categories = await resolveTermScopeCategories(
      scopedCategoryIds,
      owningContract.facilityId ?? facility.id,
    )
  }

  const effectiveTermType = termData.termType ?? ownerLookup.termType
  const effectiveAppliesTo = termData.appliesTo ?? ownerLookup.appliesTo
  const effectiveMethod = termData.rebateMethod ?? ownerLookup.rebateMethod
  const effectiveCategories =
    (updateData.categories as string[] | undefined) ?? ownerLookup.categories ?? []
  const touchesScope =
    data.appliesTo !== undefined ||
    scopedCategoryIds !== undefined ||
    data.termType !== undefined
  if (
    touchesScope &&
    missingCategoryScopeTerms([
      {
        termName: termData.termName ?? ownerLookup.termName,
        termType: effectiveTermType,
        appliesTo: effectiveAppliesTo,
        scopedCategoryIds: effectiveCategories,
      },
    ]).length > 0
  ) {
    throw new Error(
      `"${termData.termName ?? ownerLookup.termName}" is limited to a specific category, but no category is chosen. Pick the category, or set Product Scope to All Products.`,
    )
  }
  if (
    (data.rebateMethod !== undefined || data.termType !== undefined) &&
    effectiveMethod === "marginal" &&
    !supportsRebateMethodChoice(effectiveTermType)
  ) {
    throw new Error(
      "Marginal applies only to tiered spend, volume, per-use, PO and payment rebate terms. Use Cumulative for this term type.",
    )
  }

  const term = await prisma.$transaction(async (tx) => {
    const updated = await tx.contractTerm.update({
      where: { id },
      data: updateData,
      include: { tiers: { orderBy: { tierNumber: "asc" } } },
    })

    if (scopedItemNumbers !== undefined) {
      await tx.contractTermProduct.deleteMany({ where: { termId: id } })
      const normalized = normalizeScopedItemNumbers(scopedItemNumbers)
      if (normalized.length > 0) {
        await tx.contractTermProduct.createMany({
          data: normalized.map((vendorItemNo) => ({
            termId: id,
            vendorItemNo,
          })),
          skipDuplicates: true,
        })
      }
    }

    const products =
      scopedItemNumbers !== undefined
        ? normalizeScopedItemNumbers(scopedItemNumbers).map((vendorItemNo) => ({
            vendorItemNo,
          }))
        : (ownerLookup.products ?? [])
    return { ...updated, products }
  })

  await auditTermChange(user.id, "contract_term.updated", id, () => {
    const before = termAuditSnapshot(ownerLookup)
    const after = termAuditSnapshot(term)
    const changedFields = changedTermFields(before, after)
    if (changedFields.length === 0) return null
    return { contractId: term.contractId, changedFields, before, after }
  })

  if (!options?.skipRecompute) await recomputeAccrualSafe(term.contractId)

  const { products: _products, ...updatedTerm } = term
  void _products
  return serialize(updatedTerm)
}

export async function deleteContractTerm(
  id: string,
  options?: TermWriteOptions,
) {
  try {
    return await _deleteContractTermImpl(id, options)
  } catch (err) {
    console.error("[deleteContractTerm]", err, { termId: id })
    throw err
  }
}

async function _deleteContractTermImpl(
  id: string,
  options?: TermWriteOptions,
) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const term = await prisma.contractTerm.findUniqueOrThrow({
    where: { id, contract: contractsOwnedByFacility(facility.id) },
    select: { contractId: true },
  })
  const termBeforeDelete = await loadTermForAudit(id, facility.id)
  if (term) {
    await prisma.contract.findUniqueOrThrow({
      where: contractOwnershipWhere(term.contractId, facility.id),
      select: { id: true },
    })
  }

  await prisma.contractTerm.delete({ where: { id } })

  await auditTermChange(user.id, TERM_DELETED_AUDIT_ACTION, id, () => ({
    contractId: term.contractId,
    before: termBeforeDelete ? termAuditSnapshot(termBeforeDelete) : null,
    after: null,
  }))

  if (term && !options?.skipRecompute) {
    await recomputeAccrualSafe(term.contractId)
  }
}

export async function upsertContractTiers(
  termId: string,
  tiers: TierInput[],
  options?: TermWriteOptions,
) {
  try {
    return await _upsertContractTiersImpl(termId, tiers, options)
  } catch (err) {
    console.error("[upsertContractTiers]", err, { termId })
    throw err
  }
}

async function _upsertContractTiersImpl(
  termId: string,
  tiers: TierInput[],
  options?: TermWriteOptions,
) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const term = await prisma.contractTerm.findUniqueOrThrow({
    where: { id: termId, contract: contractsOwnedByFacility(facility.id) },
    select: {
      contractId: true,
      termName: true,
      tiers: { orderBy: { tierNumber: "asc" } },
    },
  })
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(term.contractId, facility.id),
    select: { id: true },
  })
  const validated = z.array(tierInputSchema).parse(tiers)

  const created = await prisma.$transaction(async (tx) => {
    await tx.contractTier.deleteMany({ where: { termId } })
    const rows = []
    for (const tier of validated) {
      rows.push(
        await tx.contractTier.create({
          data: {
            termId,
            tierNumber: tier.tierNumber,
            spendMin: tier.spendMin,
            spendMax: tier.spendMax,
            volumeMin: tier.volumeMin,
            volumeMax: tier.volumeMax,
            marketShareMin: tier.marketShareMin,
            marketShareMax: tier.marketShareMax,
            rebateType: tier.rebateType,
            rebateValue: tier.rebateValue,
          },
        }),
      )
    }
    return rows
  })

  await auditTermChange(user.id, "contract_term.tiers_updated", termId, () => {
    const before = tierAuditSnapshot(term.tiers)
    const after = tierAuditSnapshot(created)
    if (JSON.stringify(before) === JSON.stringify(after)) return null
    return { contractId: term.contractId, termName: term.termName, before, after }
  })

  if (!options?.skipRecompute) await recomputeAccrualSafe(term.contractId)

  return serialize(created)
}
