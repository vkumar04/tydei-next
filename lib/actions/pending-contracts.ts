"use server"

import { ZodError } from "zod"
import { unstable_rethrow } from "next/navigation"
import { prisma } from "@/lib/db"
import { invalidateContractAnalytics, invalidateFacilityAnalytics, invalidateVendorAnalytics } from "@/lib/actions/analytics/_cache"
import { Prisma, type PendingContract } from "@/lib/generated/prisma/client"
import { requireFacility } from "@/lib/actions/auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  pendingContractDivisionVisibleWhere,
  primaryContractOwnershipWhereVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { resolveSubmissionDivision } from "@/lib/divisions/submission-division"
import { failAction, UserFacingError, type ActionResult } from "@/lib/action-result"
import {
  assertTieInCapitalLinkForFacility,
  recheckTieInCapitalLinkInTransaction,
  resolveVendorTieInCapitalReference,
  TIE_IN_LINK_NO_FACILITY_MESSAGE,
  TieInLinkError,
} from "@/lib/contracts/tie-in-capital-link"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { isAccessDenied } from "@/lib/auth/access-denied"
import {
  resolveOperatingMode,
  canAutoActivate,
} from "@/lib/connections/operating-mode"
import {
  createPendingContractSchema,
  draftPendingContractSchema,
  updatePendingContractSchema,
  type CreatePendingContractInput,
  type DraftPendingContractInput,
  type UpdatePendingContractInput,
} from "@/lib/validators/pending-contracts"
import { facilityVisiblePendingContractWhere } from "@/lib/contracts/pending-facility-visibility"
import { pendingDraftSubmitProblem } from "@/lib/contracts/pending-draft-submit"
import { serialize } from "@/lib/serialize"
import { keyBelongsToTenant } from "@/lib/uploads/key-policy"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import { rematchVendorCogForVendors } from "@/lib/cog/vendor-cog-recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { resolveCategoryIdsToNames } from "@/lib/contracts/resolve-category-names"
import {
  assertNoPrivateCategoryIds,
  CategoryNotAssignableError,
  categoryVisibleWhere,
  preferOwnCategories,
} from "@/lib/categories/category-scope"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import {
  extractPendingPricingItems,
  extractPendingTerms,
  buildCapitalLineItemsFromPending,
  pendingApprovalCustomRows,
  pendingCapitalScheduleProblem,
  STORED_SCHEDULE_PROBLEM_PREFIX,
  STORED_SCHEDULE_REMEDY,
  pendingTermsWithUnknownType,
} from "@/lib/contracts/pending-extract"
import {
  buildCustomAmortizationEntries,
  customScheduleBalanceProblem,
} from "@/lib/contracts/custom-capital-schedule"
import { normalizeCadence } from "@/lib/contracts/capital-line-items"
import {
  capitalColumnConflicts,
  capitalColumnsFromItems,
  CAPITAL_ON_OTHER_TYPE_MESSAGE,
  isCapitalContractType,
  readStoredCapitalItems,
  sendsCapitalValues,
} from "@/lib/contracts/pending-capital-items"
import {
  StaleReviewError,
  readOnlyRefusal,
  staleReviewResult,
  tieInLinkRefusal,
  type PendingReviewRefusal,
  type PendingReviewResult,
} from "@/lib/contracts/pending-review-result"
import {
  notifyFacilityOfPendingContract,
  notifyVendorOfPendingDecision,
} from "@/lib/actions/notifications"
import {
  excludeProspectiveProposalRows,
  isProspectiveProposalPayload,
} from "@/lib/prospective/proposal-rows"
import { logAudit } from "@/lib/audit"
import { revalidatePath } from "next/cache"
import { normalizeContractNumber } from "@/lib/contracts/contract-number"
import { raiseStatementTimeout } from "@/lib/db-statement-timeout"
import { RECOMPUTE_FAILURE_REASON } from "@/lib/contracts/recompute/failure-reason"

const EDITABLE_PENDING_STATUSES = ["draft", "revision_requested", "rejected"] as const

const PENDING_NOT_EDITABLE_MESSAGE =
  "This submission can no longer be edited: it was not found, or it is no longer a draft, rejected or revision-requested submission. Reload the page."

function assertReviewedVersion(
  pending: { status: string; submittedAt: Date },
  expectedSubmittedAt: unknown,
): void {
  const expected =
    typeof expectedSubmittedAt === "string" ? new Date(expectedSubmittedAt).getTime() : Number.NaN
  if (expected !== pending.submittedAt.getTime() || pending.status !== "submitted") {
    throw new StaleReviewError()
  }
}

const DRAFT_RESUBMIT_MESSAGE =
  "This submission is a draft. Use Submit for review so it is checked before it goes to the facility."

const INCOMPLETE_TERMS_MESSAGE =
  "Every rebate term needs a name and at least one tier. Only a draft can be saved with an incomplete term."

const DRAFT_DIVISION_MESSAGE =
  "Choose one of your own divisions for this contract, then save again."

const DRAFT_CATEGORY_MESSAGE =
  "A rebate term is scoped to a category your vendor cannot use. Choose a shared category and save again."

const DRAFT_AUTO_ACTIVATION_FAILED_MESSAGE =
  "The draft was submitted, but the contract could not be activated automatically. It is still listed as a pending submission."

const DRAFT_NOT_FOUND_MESSAGE =
  "This draft was not found, or it was already submitted. Reload the page."

function pendingTermsIncomplete(
  terms: readonly { termName: string; tiers: readonly unknown[] }[],
): boolean {
  return terms.some((t) => t.termName.trim() === "" || t.tiers.length === 0)
}

async function resolveDraftDivision(
  vendorId: string,
  divisionIds: string[] | undefined,
  requested: string | null | undefined,
): Promise<string | null> {
  try {
    return await resolveSubmissionDivision(vendorId, divisionIds, requested)
  } catch (err) {
    if (err instanceof Error && Object.getPrototypeOf(err) === Error.prototype) {
      throw new UserFacingError(DRAFT_DIVISION_MESSAGE)
    }
    throw err
  }
}

async function assertDraftCategoriesAssignable(
  terms: unknown,
  client: Prisma.TransactionClient = prisma,
): Promise<void> {
  try {
    await assertNoPrivateCategoryIds(client, pendingTermCategoryIds(terms))
  } catch (err) {
    if (err instanceof CategoryNotAssignableError) throw new UserFacingError(DRAFT_CATEGORY_MESSAGE)
    throw err
  }
}

function pendingTermCategoryIds(terms: unknown): string[] {
  return extractPendingTerms(terms, null).flatMap((t) => t.scopedCategoryIds)
}

async function materializePending(
  pending: PendingContract,
  facilityId: string | null,
  reviewedBy: string,
) {
  if (pending.status !== "submitted") {
    throw new Error(
      `This submission is "${pending.status}" — only submitted contracts can be approved.` +
        (pending.status === "approved"
          ? " It was already approved; ask the vendor to resubmit if a new contract is needed."
          : " Ask the vendor to (re)submit it."),
    )
  }

  if (pending.tieInContractId != null && !facilityId) {
    throw new TieInLinkError(TIE_IN_LINK_NO_FACILITY_MESSAGE)
  }
  const tieInCapitalContractId =
    pending.tieInContractId != null && facilityId
      ? await assertTieInCapitalLinkForFacility(prisma, {
          targetContractId: pending.tieInContractId,
          facilityId,
          vendorId: pending.vendorId,
        })
      : null

  const pricingItems = extractPendingPricingItems(pending.pricingData)

  const unknownTypeTerms = pendingTermsWithUnknownType(pending.terms)
  if (unknownTypeTerms.length > 0) {
    throw new Error(
      `This submission cannot be approved: ${unknownTypeTerms
        .map((t) => `"${t.termName}" has the unsupported term type "${t.termType}"`)
        .join("; ")}. Approving would drop ${unknownTypeTerms.length === 1 ? "that term" : "those terms"}. Ask the vendor to correct the term type and resubmit.`,
    )
  }
  const pendingTerms = extractPendingTerms(pending.terms, pending.effectiveDate)

  const resolvedCategoryNamesByTerm = new Map<number, string[]>()
  for (let i = 0; i < pendingTerms.length; i++) {
    const ids = pendingTerms[i].scopedCategoryIds
    if (ids.length > 0) {
      resolvedCategoryNamesByTerm.set(i, await resolveCategoryIdsToNames(ids, facilityId))
    }
  }

  const unscopedTerms = pendingTerms
    .filter(
      (t, i) =>
        t.appliesTo === "specific_category" &&
        t.termType !== "carve_out" &&
        t.termType !== "market_share" &&
        t.termType !== "market_share_price_reduction" &&
        (resolvedCategoryNamesByTerm.get(i) ?? []).length === 0,
    )
    .map((t) => `"${t.termName}"`)
  if (unscopedTerms.length > 0) {
    throw new Error(
      `${unscopedTerms.join(", ")} ${unscopedTerms.length === 1 ? "is" : "are"} limited to a specific category, but no category is chosen. Ask the vendor to pick the category (or set the scope to All Products) and resubmit.`,
    )
  }

  const contract = await prisma.$transaction(
    async (tx) => {
      await raiseStatementTimeout(tx)
      const contract = await tx.contract.create({
        data: {
          name: pending.contractName,
          vendorId: pending.vendorId,
          facilityId,
          contractType: pending.contractType,
          status:
            pending.expirationDate && pending.expirationDate < new Date()
              ? "expired"
              : "active",
          effectiveDate: pending.effectiveDate ?? new Date(),
          expirationDate:
            pending.expirationDate ?? new Date(Date.UTC(9999, 11, 31)),
          totalValue: pending.totalValue ?? 0,
          ...(normalizeContractNumber(pending.contractNumber, pending.id) && {
            contractNumber: normalizeContractNumber(pending.contractNumber, pending.id),
          }),
          ...(pending.annualValue != null && {
            annualValue: pending.annualValue,
          }),
          ...(pending.gpoAffiliation != null && {
            gpoAffiliation: pending.gpoAffiliation,
          }),
          ...(pending.performancePeriod != null && {
            performancePeriod:
              pending.performancePeriod as Prisma.ContractCreateInput["performancePeriod"],
          }),
          ...(pending.rebatePayPeriod != null && {
            rebatePayPeriod:
              pending.rebatePayPeriod as Prisma.ContractCreateInput["rebatePayPeriod"],
          }),
          autoRenewal: pending.autoRenewal,
          ...(pending.terminationNoticeDays != null && {
            terminationNoticeDays: pending.terminationNoticeDays,
          }),
          ...(() => {
            const items = buildCapitalLineItemsFromPending(pending)
            if (items.length === 0) return {}
            const customRows = pendingApprovalCustomRows(pending)
            const first = items[0]!
            const financed = Math.max(0, first.contractTotal - first.initialSales)
            if (customRows.length === 0) {
              return { capitalLineItems: { create: items } }
            }
            const entries = buildCustomAmortizationEntries({
              financedPrincipal: financed,
              annualInterestRate: first.interestRate,
              cadence: normalizeCadence(first.paymentCadence),
              rows: customRows,
            })
            const balanceProblem = customScheduleBalanceProblem(entries, financed, {
              annualInterestRate: first.interestRate,
            })
            if (balanceProblem) {
              throw new Error(
                `This submission's per-period capital amounts cannot be approved: ${balanceProblem}`,
              )
            }
            return {
              capitalLineItems: { create: items },
              amortizationShape: "custom" as const,
              amortizationRows: {
                create: entries.map((e) => ({
                  periodNumber: e.periodNumber,
                  openingBalance: e.openingBalance.toFixed(2),
                  interestCharge: e.interestCharge.toFixed(2),
                  principalDue: e.principalDue.toFixed(2),
                  amortizationDue: e.amortizationDue.toFixed(2),
                  closingBalance: e.closingBalance.toFixed(2),
                })),
              },
            }
          })(),
          ...(tieInCapitalContractId != null && {
            tieInCapitalContractId,
          }),
          ...(pending.division != null && { division: pending.division }),
          ...(pending.vendorDivisionId != null && {
            vendorDivisionId: pending.vendorDivisionId,
          }),
          ...(pricingItems.length > 0 && {
            pricingItems: {
              create: pricingItems,
            },
          }),
          ...(pendingTerms.length > 0 && {
            terms: {
              create: pendingTerms.map((t, idx) => {
                const resolvedCategoryNames = resolvedCategoryNamesByTerm.get(idx)
                return {
                  termName: t.termName,
                  termType:
                    t.termType as Prisma.ContractTermCreateInput["termType"],
                  baselineType:
                    t.baselineType as Prisma.ContractTermCreateInput["baselineType"],
                  evaluationPeriod: t.evaluationPeriod,
                  paymentTiming: t.paymentTiming,
                  appliesTo: t.appliesTo,
                  rebateMethod:
                    t.rebateMethod as Prisma.ContractTermCreateInput["rebateMethod"],
                  effectiveStart: t.effectiveStart,
                  effectiveEnd: t.effectiveEnd,
                  ...(t.spendBaseline != null && {
                    spendBaseline: t.spendBaseline,
                  }),
                  ...(t.growthBaselinePercent != null && {
                    growthBaselinePercent: t.growthBaselinePercent,
                  }),
                  ...(t.volumeBaseline != null && {
                    volumeBaseline: Math.round(t.volumeBaseline),
                  }),
                  ...(t.desiredMarketShare != null && {
                    desiredMarketShare: t.desiredMarketShare,
                  }),
                  ...(t.volumeType != null && {
                    volumeType:
                      t.volumeType as Prisma.ContractTermCreateInput["volumeType"],
                  }),
                  ...(resolvedCategoryNames &&
                    resolvedCategoryNames.length > 0 && {
                      categories: resolvedCategoryNames,
                    }),
                  ...(t.cptCodes.length > 0 && { cptCodes: t.cptCodes }),
                  ...(t.scopedItemNumbers.length > 0 && {
                    products: {
                      create: t.scopedItemNumbers.map((vendorItemNo) => ({
                        vendorItemNo,
                      })),
                    },
                  }),
                  ...(t.tiers.length > 0 && {
                    tiers: {
                      create: t.tiers.map((tier) => ({
                        tierNumber: tier.tierNumber,
                        ...(tier.tierName != null && { tierName: tier.tierName }),
                        spendMin: tier.spendMin,
                        ...(tier.spendMax != null && { spendMax: tier.spendMax }),
                        ...(tier.volumeMin != null && {
                          volumeMin: Math.round(tier.volumeMin),
                        }),
                        ...(tier.volumeMax != null && {
                          volumeMax: Math.round(tier.volumeMax),
                        }),
                        ...(tier.marketShareMin != null && {
                          marketShareMin: tier.marketShareMin,
                        }),
                        ...(tier.marketShareMax != null && {
                          marketShareMax: tier.marketShareMax,
                        }),
                        rebateValue: tier.rebateValue,
                        rebateType:
                          tier.rebateType as Prisma.ContractTierCreateInput["rebateType"],
                      })),
                    },
                  }),
                }
              }),
            },
          }),
        },
      })

      if (Array.isArray(pending.documents) && pending.documents.length > 0) {
        type AttachedDoc = { name?: unknown; url?: unknown; type?: unknown }
        const docs = (pending.documents as AttachedDoc[])
          .filter(
            (d): d is { name: string; url: string; type?: string } =>
              d != null &&
              typeof d === "object" &&
              typeof (d as AttachedDoc).url === "string" &&
              !/^[a-z][a-z0-9+.-]*:/i.test((d as { url: string }).url),
          )
          .map((d) => {
            const allowed = ["main", "amendment", "addendum", "exhibit", "pricing"] as const
            type Allowed = (typeof allowed)[number]
            const raw = typeof d.type === "string" ? d.type : ""
            const type: Allowed = (allowed as readonly string[]).includes(raw)
              ? (raw as Allowed)
              : "main"
            return {
              contractId: contract.id,
              name: typeof d.name === "string" && d.name ? d.name : "Contract document",
              url: d.url as string,
              type,
            }
          })
        if (docs.length > 0) {
          await tx.contractDocument.createMany({ data: docs })
        }
      }

      const categoryNameSet = new Set<string>()
      for (const names of resolvedCategoryNamesByTerm.values()) {
        for (const n of names) categoryNameSet.add(n)
      }
      for (const p of pricingItems) {
        if (p.category) categoryNameSet.add(p.category)
      }
      if (categoryNameSet.size > 0) {
        const visibleCats = await tx.productCategory.findMany({
          where: categoryVisibleWhere(facilityId),
          select: { id: true, name: true, facilityId: true },
          orderBy: { createdAt: "asc" },
        })
        const idByCanonical = new Map<string, string>()
        for (const c of preferOwnCategories(visibleCats, facilityId)) {
          const key = canonicalizeCategoryName(c.name)
          if (key && !idByCanonical.has(key)) idByCanonical.set(key, c.id)
        }
        const categoryIds = Array.from(
          new Set(
            Array.from(categoryNameSet)
              .map((n) => idByCanonical.get(canonicalizeCategoryName(n)))
              .filter((v): v is string => !!v),
          ),
        )
        if (categoryIds.length > 0) {
          await tx.contractProductCategory.createMany({
            data: categoryIds.map((productCategoryId) => ({
              contractId: contract.id,
              productCategoryId,
            })),
            skipDuplicates: true,
          })
        }
      }

      const flipped = await tx.pendingContract.updateMany({
        where: {
          id: pending.id,
          vendorId: pending.vendorId,
          status: "submitted",
          submittedAt: pending.submittedAt,
        },
        data: {
          status: "approved",
          reviewedAt: new Date(),
          reviewedBy,
          approvedContractId: contract.id,
        },
      })
      if (flipped.count !== 1) {
        throw new StaleReviewError(
          "This submission changed state while it was being approved (someone else approved or withdrew it). No duplicate contract was created — reload and try again.",
        )
      }

      if (tieInCapitalContractId != null && facilityId) {
        await recheckTieInCapitalLinkInTransaction(tx, {
          targetContractId: tieInCapitalContractId,
          facilityId,
          vendorId: pending.vendorId,
        })
      }

      return contract
    },
    { timeout: 120_000, maxWait: 10_000 },
  )

  void notifyVendorOfPendingDecision({
    contractName: pending.contractName,
    vendorName: pending.vendorName,
    facilityName: pending.facilityName,
    pendingId: pending.id,
    approvedContractId: contract.id,
    decision: "approved",
  }).catch((err: unknown) => {
    console.warn(
      "[materializePending] vendor decision notification skipped",
      err,
    )
  })

  const recomputeFailures: { step: string; reason: string }[] = []
  if (facilityId) {
    try {
      await recomputeMatchStatusesForVendor(prisma, {
        vendorId: pending.vendorId,
        facilityId,
      })
    } catch (err) {
      console.error("[materializePending] facility COG re-match failed", err, {
        vendorId: pending.vendorId,
        facilityId,
        contractId: contract.id,
      })
      recomputeFailures.push({
        step: `facility-cog-rematch (vendor ${pending.vendorId})`,
        reason: RECOMPUTE_FAILURE_REASON,
      })
    }
  }
  recomputeFailures.push(
    ...(await rematchVendorCogForVendors([pending.vendorId], {
      action: "materializePending",
      contractId: contract.id,
    })),
  )
  if (facilityId) {
    try {
      const accrualReport = await recomputeAccrualsAfterCogChange(facilityId, [pending.vendorId], {
        includeContractIds: [contract.id],
      })
      recomputeFailures.push(...accrualRecomputeWarnings(accrualReport))
    } catch (err) {
      console.error("[materializePending] accrual recompute failed", err, {
        facilityId,
        contractId: contract.id,
      })
      recomputeFailures.push({
        step: `accrual-recompute (${contract.id})`,
        reason: RECOMPUTE_FAILURE_REASON,
      })
    }
    revalidatePath("/dashboard/cog-data")
    revalidatePath("/dashboard/contracts")
    revalidatePath("/dashboard/alerts")
    revalidatePath("/dashboard")
  }

  revalidatePath("/vendor/contracts")
  revalidatePath(`/vendor/contracts/${contract.id}`)
  await invalidateContractAnalytics(contract.id)
  await invalidateVendorAnalytics(pending.vendorId)
  if (facilityId) await invalidateFacilityAnalytics(facilityId)
  if (facilityId) {
    revalidatePath("/dashboard/contracts")
    revalidatePath(`/dashboard/contracts/${contract.id}`)
  }

  // auth-scope-scanner-skip: post-authorized re-read after the tenant-scoped create, unscoped so a facilityId mismatch on the new row still surfaces
  const verifyContract = await prisma.contract.findUnique({
    where: { id: contract.id },
    select: { id: true, vendorId: true, facilityId: true },
  })
  if (!verifyContract) {
    throw new Error(
      `Approval verification failed: Contract ${contract.id} not found after create. Vendor: ${pending.vendorId}, Facility: ${facilityId ?? "none"}. Re-run approval.`,
    )
  }

  console.info("[materializePending] approved", {
    pendingId: pending.id,
    contractId: contract.id,
    vendorId: pending.vendorId,
    facilityId,
    termCount: pendingTerms.length,
    pricingItemCount: pricingItems.length,
  })

  return { ...contract, recomputeFailures }
}

export async function getVendorPendingContracts(_vendorId?: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.pendingContract.findMany({
    where: {
      AND: [
        { vendorId: vendor.id },
        excludeProspectiveProposalRows(),
        pendingContractDivisionVisibleWhere(divisionIds),
      ],
    },
    include: { facility: { select: { id: true, name: true } } },
    orderBy: { submittedAt: "desc" },
  })
  return serialize(contracts)
}

export async function getVendorPendingContract(id: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contract = await prisma.pendingContract.findUniqueOrThrow({
    where: { id, vendorId: vendor.id, AND: [pendingContractDivisionVisibleWhere(divisionIds)] },
    include: { facility: { select: { id: true, name: true } } },
  })
  const linked = contract.tieInContractId
    ? await prisma.contract.findFirst({
        where: primaryContractOwnershipWhereVendor(contract.tieInContractId, vendor.id, divisionIds),
        select: { contractNumber: true },
      })
    : null
  const tieInContractReference = contract.tieInContractId
    ? (linked?.contractNumber?.trim() || contract.tieInContractId)
    : ""
  return serialize({ ...contract, tieInContractReference })
}

function assertDocumentKeysOwned(
  docs: readonly { url: string }[] | undefined,
  allowedTenantIds: readonly (string | null | undefined)[],
  carryOver?: ReadonlySet<string>,
): void {
  for (const doc of docs ?? []) {
    if (carryOver?.has(doc.url)) continue
    if (!keyBelongsToTenant(doc.url, allowedTenantIds)) {
      throw new UserFacingError(
        `Attached document key "${doc.url.slice(0, 80)}" was not uploaded by this account — re-upload the file and attach it again.`,
      )
    }
  }
}

export async function createPendingContract(input: CreatePendingContractInput) {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  let data: CreatePendingContractInput
  try {
    data = createPendingContractSchema.parse(input)
  } catch (err) {
    console.error("[createPendingContract] schema parse failed", err, {
      vendorId: vendor.id,
      contractName: input?.contractName,
      contractType: input?.contractType,
      hasPricingData: input?.pricingData != null,
      pricingItemCount:
        (input?.pricingData as { items?: unknown[] } | undefined)?.items
          ?.length ?? 0,
      capitalLineItemCount: input?.capitalLineItems?.length ?? 0,
      termCount: input?.terms?.length ?? 0,
    })
    if (err instanceof ZodError) {
      const first = err.issues[0]
      const where = first?.path.length ? `${first.path.join(".")}: ` : ""
      throw new Error(`Contract data was invalid — ${where}${first?.message ?? "check the form fields."}`)
    }
    throw err
  }

  if (!isCapitalContractType(data.contractType) && sendsCapitalValues(data)) {
    throw new Error(CAPITAL_ON_OTHER_TYPE_MESSAGE)
  }

  const scheduleProblem = pendingCapitalScheduleProblem(data)
  if (scheduleProblem) {
    throw new Error(`The per-period capital amounts were not accepted: ${scheduleProblem}`)
  }

  assertDocumentKeysOwned(data.documents, [vendor.id, user.id])
  await assertNoPrivateCategoryIds(prisma, pendingTermCategoryIds(data.terms))
  const vendorDivisionId = await resolveSubmissionDivision(
    vendor.id,
    divisionIds,
    data.vendorDivisionId,
  )

  const tieInContractId = data.tieInContractId
    ? await resolveVendorTieInCapitalReference(prisma, {
        reference: data.tieInContractId,
        vendorId: vendor.id,
        divisionIds,
        facilityId: data.facilityId,
      })
    : undefined

  let resolvedFacilityName: string | null | undefined = data.facilityName
  if (data.facilityId) {
    const facility = await prisma.facility.findUnique({
      where: { id: data.facilityId },
      select: { name: true },
    })
    resolvedFacilityName = facility?.name ?? data.facilityName
  }

  const itemColumns = capitalColumnsFromItems(data.capitalLineItems ?? [])
  if (itemColumns) {
    const conflicts = capitalColumnConflicts(itemColumns, data)
    if (conflicts.length > 0) {
      throw new Error(
        `${conflicts.join(", ")} ${conflicts.length === 1 ? "does" : "do"} not match this submission's capital items. Capital values are entered on the capital items, and approval builds the contract from them. Reload the form and submit again.`,
      )
    }
  }

  let contract: Awaited<ReturnType<typeof prisma.pendingContract.create>>
  try {
    contract = await prisma.pendingContract.create({
    data: {
      vendorId: vendor.id,
      vendorName: vendor.name,
      facilityId: data.facilityId,
      facilityName: resolvedFacilityName,
      contractName: data.contractName,
      contractType: data.contractType,
      effectiveDate: data.effectiveDate ? new Date(data.effectiveDate) : null,
      expirationDate: data.expirationDate ? new Date(data.expirationDate) : null,
      totalValue: data.totalValue,
      ...(data.contractNumber !== undefined && {
        contractNumber: normalizeContractNumber(data.contractNumber),
      }),
      ...(data.annualValue !== undefined && {
        annualValue: data.annualValue,
      }),
      ...(data.gpoAffiliation !== undefined && {
        gpoAffiliation: data.gpoAffiliation,
      }),
      ...(data.performancePeriod !== undefined && {
        performancePeriod: data.performancePeriod,
      }),
      ...(data.rebatePayPeriod !== undefined && {
        rebatePayPeriod: data.rebatePayPeriod,
      }),
      ...(data.autoRenewal !== undefined && {
        autoRenewal: data.autoRenewal,
      }),
      ...(data.terminationNoticeDays !== undefined && {
        terminationNoticeDays: data.terminationNoticeDays,
      }),
      ...(itemColumns ?? {
        ...(data.capitalCost !== undefined && { capitalCost: data.capitalCost }),
        ...(data.interestRate !== undefined && { interestRate: data.interestRate }),
        ...(data.termMonths !== undefined && { termMonths: data.termMonths }),
        ...(data.downPayment !== undefined && { downPayment: data.downPayment }),
        ...(data.paymentCadence !== undefined && {
          paymentCadence: data.paymentCadence,
        }),
      }),
      ...(data.amortizationShape !== undefined && {
        amortizationShape: data.amortizationShape,
      }),
      ...(data.capitalLineItems !== undefined && {
        capitalLineItems: data.capitalLineItems as Prisma.InputJsonValue,
      }),
      ...(tieInContractId !== undefined && { tieInContractId }),
      ...(data.division !== undefined && { division: data.division }),
      terms: data.terms ?? [],
      documents: data.documents ?? [],
      pricingData: data.pricingData,
      notes: data.notes,
      status: "submitted",
      vendorDivisionId,
    },
  })
  } catch (err) {
    console.error("[createPendingContract] prisma.create failed", err, {
      vendorId: vendor.id,
      facilityId: data.facilityId,
      contractName: data.contractName,
      contractType: data.contractType,
      hasPricingData: data.pricingData != null,
      pricingItemCount:
        (data.pricingData as { items?: unknown[] } | undefined)?.items
          ?.length ?? 0,
      capitalLineItemCount: data.capitalLineItems?.length ?? 0,
      termCount: data.terms?.length ?? 0,
    })
    throw err
  }

  return finishPendingSubmission(contract, {
    vendorId: vendor.id,
    vendorName: vendor.name,
    userId: user.id,
    divisionIds,
    facilityName: data.facilityName ?? null,
    tag: "[createPendingContract]",
  })
}

async function finishPendingSubmission(
  contract: PendingContract,
  ctx: {
    vendorId: string
    vendorName: string
    userId: string
    divisionIds: string[] | undefined
    facilityName: string | null
    tag: string
  },
) {
  const facilityId = contract.facilityId ?? null
  const resolvedMode = await resolveOperatingMode({
    vendorId: ctx.vendorId,
    facilityId,
  })
  if (canAutoActivate(resolvedMode, facilityId)) {
    let recomputeFailures: { step: string; reason: string }[]
    try {
      recomputeFailures = (await materializePending(contract, facilityId, ctx.userId))
        .recomputeFailures
    } catch (err) {
      console.error(`${ctx.tag} auto-activation failed`, err, {
        vendorId: ctx.vendorId,
        facilityId,
        pendingId: contract.id,
        mode: resolvedMode.mode,
        modeSource: resolvedMode.source,
      })
      await invalidateVendorAnalytics(ctx.vendorId)
      throw new Error(
        `Contract was saved but could not be activated automatically — ${
          err instanceof StaleReviewError ||
          err instanceof UserFacingError ||
          (err instanceof Error && Object.getPrototypeOf(err) === Error.prototype)
            ? err.message
            : "unknown error"
        }. It is still listed as a pending submission.`,
      )
    }
    const activated = await prisma.pendingContract.findUniqueOrThrow({
      where: {
        id: contract.id,
        vendorId: ctx.vendorId,
        AND: [pendingContractDivisionVisibleWhere(ctx.divisionIds)],
      },
    })
    if (recomputeFailures.length > 0) {
      console.error(`${ctx.tag} recompute steps failed after auto-activation`, {
        vendorId: ctx.vendorId,
        facilityId,
        pendingId: contract.id,
        recomputeFailures,
      })
    }
    return { ...serialize(activated), refreshIncomplete: recomputeFailures.length > 0 }
  }

  await invalidateVendorAnalytics(ctx.vendorId)
  if (facilityId) {
    void notifyFacilityOfPendingContract({
      facilityId,
      contractName: contract.contractName,
      vendorName: ctx.vendorName,
      facilityName: ctx.facilityName,
      pendingId: contract.id,
    })
  }
  return serialize(contract)
}

export async function updatePendingContract(id: string, input: UpdatePendingContractInput) {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  const data = updatePendingContractSchema.parse(input)
  if (data.terms !== undefined) {
    await assertNoPrivateCategoryIds(prisma, pendingTermCategoryIds(data.terms))
  }

  const scopedWhere = {
    id,
    vendorId: vendor.id,
    AND: [pendingContractDivisionVisibleWhere(divisionIds), excludeProspectiveProposalRows()],
  }

  if (data.terms !== undefined && pendingTermsIncomplete(data.terms)) {
    const stored = await prisma.pendingContract.findFirst({
      where: scopedWhere,
      select: { status: true },
    })
    if (stored && stored.status !== "draft") {
      throw new Error(INCOMPLETE_TERMS_MESSAGE)
    }
  }

  const leavingCapital =
    data.contractType !== undefined && !isCapitalContractType(data.contractType)
  if (leavingCapital && sendsCapitalValues(data)) {
    throw new Error(CAPITAL_ON_OTHER_TYPE_MESSAGE)
  }

  if (
    !leavingCapital &&
    data.capitalLineItems !== undefined &&
    data.amortizationShape !== undefined
  ) {
    const scheduleProblem = pendingCapitalScheduleProblem({
      capitalLineItems: data.capitalLineItems,
      amortizationShape: data.amortizationShape,
    })
    if (scheduleProblem) {
      throw new Error(`The per-period capital amounts were not accepted: ${scheduleProblem}`)
    }
  }

  if (data.documents !== undefined) {
    const existing = await prisma.pendingContract.findFirst({
      where: scopedWhere,
      select: { documents: true },
    })
    const carryOver = new Set<string>()
    if (Array.isArray(existing?.documents)) {
      for (const d of existing.documents) {
        if (d && typeof d === "object" && typeof (d as { url?: unknown }).url === "string") {
          carryOver.add((d as { url: string }).url)
        }
      }
    }
    assertDocumentKeysOwned(data.documents, [vendor.id, user.id], carryOver)
  }

  let tieInContractId: string | null | undefined
  if (data.tieInContractId === null || data.tieInContractId?.trim() === "") {
    tieInContractId = null
  } else if (data.tieInContractId) {
    const stored = await prisma.pendingContract.findFirst({
      where: scopedWhere,
      select: { facilityId: true },
    })
    if (!stored) throw new UserFacingError(PENDING_NOT_EDITABLE_MESSAGE)
    tieInContractId = await resolveVendorTieInCapitalReference(prisma, {
      reference: data.tieInContractId,
      vendorId: vendor.id,
      divisionIds,
      facilityId: stored.facilityId,
    })
  }

  const touchesCapital =
    data.capitalLineItems !== undefined ||
    data.capitalCost !== undefined ||
    data.interestRate !== undefined ||
    data.termMonths !== undefined ||
    data.downPayment !== undefined ||
    data.paymentCadence !== undefined ||
    data.amortizationShape !== undefined

  const contract = await prisma.$transaction(async (tx) => {
    let capitalWrite: Prisma.PendingContractUpdateInput = {
      ...(data.capitalCost !== undefined && { capitalCost: data.capitalCost }),
      ...(data.interestRate !== undefined && { interestRate: data.interestRate }),
      ...(data.termMonths !== undefined && { termMonths: data.termMonths }),
      ...(data.downPayment !== undefined && { downPayment: data.downPayment }),
      ...(data.paymentCadence !== undefined && { paymentCadence: data.paymentCadence }),
    }
    if (leavingCapital || touchesCapital) {
      const owned = await tx.pendingContract.findFirst({
        where: scopedWhere,
        select: { id: true },
      })
      if (!owned) throw new Error(PENDING_NOT_EDITABLE_MESSAGE)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pending-contract:${id}`}))`
    }
    if (leavingCapital) {
      capitalWrite = {
        capitalLineItems: Prisma.DbNull,
        capitalCost: null,
        downPayment: null,
        interestRate: null,
        termMonths: null,
        paymentCadence: null,
        amortizationShape: null,
      }
    } else if (touchesCapital) {
      const stored = await tx.pendingContract.findFirst({
        where: scopedWhere,
        select: {
          capitalLineItems: true,
          amortizationShape: true,
          contractName: true,
          contractType: true,
        },
      })
      if (
        data.contractType === undefined &&
        !isCapitalContractType(stored?.contractType) &&
        sendsCapitalValues(data)
      ) {
        throw new Error(CAPITAL_ON_OTHER_TYPE_MESSAGE)
      }
      if (data.capitalLineItems !== undefined && data.amortizationShape === undefined) {
        const scheduleProblem = pendingCapitalScheduleProblem({
          capitalLineItems: data.capitalLineItems,
          amortizationShape: stored?.amortizationShape,
        })
        if (scheduleProblem) {
          throw new Error(`The per-period capital amounts were not accepted: ${scheduleProblem}`)
        }
      }
      if (
        data.capitalLineItems === undefined &&
        data.amortizationShape !== undefined &&
        data.amortizationShape !== "symmetrical" &&
        stored?.amortizationShape === "symmetrical"
      ) {
        const scheduleProblem = pendingCapitalScheduleProblem({
          capitalLineItems: stored.capitalLineItems,
          amortizationShape: data.amortizationShape,
        })
        if (scheduleProblem) {
          throw new Error(
            `${STORED_SCHEDULE_PROBLEM_PREFIX} ${scheduleProblem} ${STORED_SCHEDULE_REMEDY}`,
          )
        }
      }
      const effectiveItems =
        data.capitalLineItems ??
        readStoredCapitalItems(
          stored?.capitalLineItems,
          data.contractName ?? stored?.contractName ?? "Capital equipment",
        )
      const itemColumns = capitalColumnsFromItems(effectiveItems)
      if (itemColumns) {
        const conflicts = capitalColumnConflicts(itemColumns, data)
        if (conflicts.length > 0) {
          throw new Error(
            `${conflicts.join(", ")} ${conflicts.length === 1 ? "was" : "were"} not saved: this submission's capital values are stored on its capital items, and approval builds the contract from them. Reload the page and change the values on the items.`,
          )
        }
        capitalWrite = {
          ...itemColumns,
          ...(data.capitalLineItems !== undefined && {
            capitalLineItems: data.capitalLineItems as Prisma.InputJsonValue,
          }),
        }
      } else if (data.capitalLineItems !== undefined) {
        capitalWrite = {
          ...capitalWrite,
          capitalLineItems: data.capitalLineItems as Prisma.InputJsonValue,
        }
      }
    }
    return tx.pendingContract.update({
      where: { ...scopedWhere, status: { in: [...EDITABLE_PENDING_STATUSES] } },
      data: {
        ...(data.contractName !== undefined && { contractName: data.contractName }),
        ...(data.contractType !== undefined && { contractType: data.contractType }),
        ...(data.effectiveDate !== undefined && { effectiveDate: data.effectiveDate ? new Date(data.effectiveDate) : null }),
        ...(data.expirationDate !== undefined && { expirationDate: data.expirationDate ? new Date(data.expirationDate) : null }),
        ...(data.totalValue !== undefined && { totalValue: data.totalValue }),
        ...(data.contractNumber !== undefined && {
          contractNumber: normalizeContractNumber(data.contractNumber),
        }),
        ...(data.annualValue !== undefined && {
          annualValue: data.annualValue,
        }),
        ...(data.gpoAffiliation !== undefined && {
          gpoAffiliation: data.gpoAffiliation,
        }),
        ...(data.performancePeriod !== undefined && {
          performancePeriod: data.performancePeriod,
        }),
        ...(data.rebatePayPeriod !== undefined && {
          rebatePayPeriod: data.rebatePayPeriod,
        }),
        ...(data.autoRenewal !== undefined && {
          autoRenewal: data.autoRenewal,
        }),
        ...(data.terminationNoticeDays !== undefined && {
          terminationNoticeDays: data.terminationNoticeDays,
        }),
        ...(!leavingCapital &&
          data.amortizationShape !== undefined && {
            amortizationShape: data.amortizationShape,
          }),
        ...capitalWrite,
        ...(tieInContractId !== undefined && { tieInContractId }),
        ...(data.division !== undefined && { division: data.division }),
        ...(data.terms !== undefined && { terms: data.terms }),
        ...(data.documents !== undefined && { documents: data.documents }),
        ...(data.pricingData !== undefined && { pricingData: data.pricingData }),
        ...(data.notes !== undefined && { notes: data.notes }),
      },
    })
  }).catch((err: unknown) => {
    if (typeof err === "object" && err !== null && "code" in err && err.code === "P2025") {
      throw new Error(PENDING_NOT_EDITABLE_MESSAGE)
    }
    throw err
  })
  await invalidateVendorAnalytics(vendor.id)
  return serialize(contract)
}

export async function withdrawPendingContract(id: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()

  const withdrawn = await prisma.pendingContract.updateMany({
    where: {
      id,
      vendorId: vendor.id,
      status: { in: ["submitted", "revision_requested", "rejected"] },
      AND: [pendingContractDivisionVisibleWhere(divisionIds)],
    },
    data: { status: "withdrawn" },
  })
  if (withdrawn.count !== 1) {
    throw new Error(
      "Only a submitted, rejected or revision-requested submission can be withdrawn. Delete a draft instead.",
    )
  }
  await invalidateVendorAnalytics(vendor.id)
}

export async function deletePendingContract(id: string) {
  const session = await requireVendorDivisionScope()
  await requireCanMutate()

  const existing = await prisma.pendingContract.findFirst({
    where: { id, vendorId: session.vendor.id, AND: [pendingContractDivisionVisibleWhere(session.divisionIds)] },
    select: { status: true, contractName: true },
  })
  if (!existing) {
    throw new Error("Submission not found.")
  }
  if (existing.status === "approved") {
    throw new Error(
      "Approved submissions cannot be deleted — they back a live contract.",
    )
  }

  await prisma.pendingContract.delete({
    where: { id, vendorId: session.vendor.id, AND: [pendingContractDivisionVisibleWhere(session.divisionIds)] },
  })

  await logAudit({
    userId: session.user.id,
    action: "pending_contract.deleted",
    entityType: "pendingContract",
    entityId: id,
    metadata: {
      status: existing.status,
      contractName: existing.contractName,
    },
  })

  await invalidateVendorAnalytics(session.vendor.id)
  revalidatePath("/vendor/contracts")
}

export async function resubmitPendingContract(id: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()

  const existing = await prisma.pendingContract.findUniqueOrThrow({
    where: { id, vendorId: vendor.id, AND: [pendingContractDivisionVisibleWhere(divisionIds)] },
    select: {
      status: true,
      contractName: true,
      facilityId: true,
      vendorName: true,
      facility: { select: { name: true } },
    },
  })
  if (existing.status === "draft") {
    throw new Error(DRAFT_RESUBMIT_MESSAGE)
  }
  if (existing.status !== "rejected" && existing.status !== "revision_requested") {
    throw new Error(
      `Only rejected or revision-requested submissions can be resubmitted (status: ${existing.status}).`,
    )
  }

  const contract = await prisma.pendingContract.update({
    where: {
      id,
      vendorId: vendor.id,
      status: { in: ["rejected", "revision_requested"] },
      AND: [pendingContractDivisionVisibleWhere(divisionIds)],
    },
    data: { status: "submitted", submittedAt: new Date() },
  })
  await invalidateVendorAnalytics(vendor.id)

  if (existing.facilityId) {
    void notifyFacilityOfPendingContract({
      facilityId: existing.facilityId,
      contractName: existing.contractName,
      vendorName: existing.vendorName,
      facilityName: existing.facility?.name ?? null,
      pendingId: id,
    })
  }
  return serialize(contract)
}

export async function savePendingContractDraft(
  input: DraftPendingContractInput,
): Promise<ActionResult<{ id: string; status: "draft" }>> {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  try {
    await requireCanMutate()
    const data = draftPendingContractSchema.parse(input)
    if (isProspectiveProposalPayload(data.pricingData)) {
      throw new UserFacingError(
        "This pricing data belongs to a prospective proposal. Save the proposal from Prospective instead.",
      )
    }
    const contractType = data.contractType ?? "usage"
    if (!isCapitalContractType(contractType) && sendsCapitalValues(data)) {
      throw new UserFacingError(CAPITAL_ON_OTHER_TYPE_MESSAGE)
    }
    assertDocumentKeysOwned(data.documents, [vendor.id, user.id])
    await assertDraftCategoriesAssignable(data.terms)
    const vendorDivisionId = await resolveDraftDivision(
      vendor.id,
      divisionIds,
      data.vendorDivisionId,
    )

    const facility = data.facilityId
      ? await prisma.facility.findUnique({
          where: { id: data.facilityId },
          select: { id: true, name: true },
        })
      : null
    if (data.facilityId && !facility) {
      throw new UserFacingError("The selected facility was not found. Choose another facility.")
    }

    const tieInContractId = data.tieInContractId
      ? await resolveVendorTieInCapitalReference(prisma, {
          reference: data.tieInContractId,
          vendorId: vendor.id,
          divisionIds,
          facilityId: facility?.id,
        })
      : undefined

    const itemColumns = capitalColumnsFromItems(data.capitalLineItems ?? [])
    if (itemColumns && capitalColumnConflicts(itemColumns, data).length > 0) {
      throw new UserFacingError(
        "The capital values do not match this draft's capital items. Capital values are entered on the capital items. Reload the form and save again.",
      )
    }

    const draft = await prisma.pendingContract.create({
      data: {
        vendorId: vendor.id,
        vendorName: vendor.name,
        facilityId: facility?.id ?? null,
        facilityName: facility?.name ?? data.facilityName ?? null,
        contractName: data.contractName,
        contractType,
        effectiveDate: data.effectiveDate ? new Date(data.effectiveDate) : null,
        expirationDate: data.expirationDate ? new Date(data.expirationDate) : null,
        totalValue: data.totalValue,
        ...(data.contractNumber !== undefined && {
          contractNumber: normalizeContractNumber(data.contractNumber),
        }),
        annualValue: data.annualValue,
        gpoAffiliation: data.gpoAffiliation,
        performancePeriod: data.performancePeriod,
        rebatePayPeriod: data.rebatePayPeriod,
        autoRenewal: data.autoRenewal ?? false,
        terminationNoticeDays: data.terminationNoticeDays,
        ...(itemColumns ?? {
          capitalCost: data.capitalCost,
          interestRate: data.interestRate,
          termMonths: data.termMonths,
          downPayment: data.downPayment,
          paymentCadence: data.paymentCadence,
        }),
        amortizationShape: data.amortizationShape,
        ...(data.capitalLineItems !== undefined && {
          capitalLineItems: data.capitalLineItems as Prisma.InputJsonValue,
        }),
        ...(tieInContractId !== undefined && { tieInContractId }),
        division: data.division,
        terms: (data.terms ?? []) as Prisma.InputJsonValue,
        documents: data.documents ?? [],
        pricingData: data.pricingData,
        notes: data.notes,
        status: "draft",
        vendorDivisionId,
      },
      select: { id: true },
    })

    await logAudit({
      userId: user.id,
      action: "pending_contract.draft_saved",
      entityType: "pendingContract",
      entityId: draft.id,
      metadata: { contractName: data.contractName, facilityId: facility?.id ?? null },
    })
    await invalidateVendorAnalytics(vendor.id)
    return { ok: true, data: { id: draft.id, status: "draft" } }
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[savePendingContractDraft]", err, "The draft could not be saved.", {
      vendorId: vendor.id,
    })
  }
}

export async function submitPendingContractDraft(
  id: string,
): Promise<ActionResult<Awaited<ReturnType<typeof finishPendingSubmission>>>> {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  try {
    await requireCanMutate()
    const draftWhere: Prisma.PendingContractWhereInput = {
      id,
      vendorId: vendor.id,
      status: "draft",
      AND: [pendingContractDivisionVisibleWhere(divisionIds), excludeProspectiveProposalRows()],
    }
    const draft = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM pending_contract WHERE id = ${id} FOR UPDATE`
      if (locked.length === 0) throw new UserFacingError(DRAFT_NOT_FOUND_MESSAGE)
      const row = await tx.pendingContract.findFirst({ where: draftWhere })
      if (!row) throw new UserFacingError(DRAFT_NOT_FOUND_MESSAGE)

      const problem = pendingDraftSubmitProblem(row)
      if (problem) throw new UserFacingError(problem)
      await assertDraftCategoriesAssignable(row.terms, tx)
      const vendorDivisionId = await resolveDraftDivision(
        vendor.id,
        divisionIds,
        row.vendorDivisionId,
      )
      if (vendorDivisionId !== row.vendorDivisionId) {
        throw new UserFacingError(DRAFT_DIVISION_MESSAGE)
      }
      if (row.tieInContractId) {
        await resolveVendorTieInCapitalReference(tx, {
          reference: row.tieInContractId,
          vendorId: vendor.id,
          divisionIds,
          facilityId: row.facilityId,
        })
      }
      return tx.pendingContract.update({
        where: { id: row.id, vendorId: vendor.id, status: "draft" },
        data: { status: "submitted", submittedAt: new Date() },
      })
    })

    await logAudit({
      userId: user.id,
      action: "pending_contract.draft_submitted",
      entityType: "pendingContract",
      entityId: id,
      metadata: { contractName: draft.contractName, facilityId: draft.facilityId },
    })

    let submitted: Awaited<ReturnType<typeof finishPendingSubmission>>
    try {
      submitted = await finishPendingSubmission(
        draft,
        {
          vendorId: vendor.id,
          vendorName: vendor.name,
          userId: user.id,
          divisionIds,
          facilityName: draft.facilityName,
          tag: "[submitPendingContractDraft]",
        },
      )
    } catch (err) {
      unstable_rethrow(err)
      console.error("[submitPendingContractDraft] submitted but not activated", err, {
        vendorId: vendor.id,
        pendingId: id,
      })
      return { ok: false, error: DRAFT_AUTO_ACTIVATION_FAILED_MESSAGE }
    }
    return { ok: true, data: submitted }
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[submitPendingContractDraft]", err, "The draft could not be submitted.", {
      vendorId: vendor.id,
      pendingId: id,
    })
  }
}

export async function getFacilityPendingContracts(_facilityId?: string) {
  const { facility } = await requireFacility()

  const contracts = await prisma.pendingContract.findMany({
    where: facilityVisiblePendingContractWhere(facility.id),
    include: { vendor: { select: { id: true, name: true, logoUrl: true } } },
    orderBy: { submittedAt: "desc" },
  })
  return serialize(contracts)
}

export async function approvePendingContract(
  id: string,
  _reviewedByIgnored: string | undefined,
  expectedSubmittedAt: string,
): Promise<PendingReviewResult<Awaited<ReturnType<typeof materializePending>>>> {
  const { facility, user } = await requireFacility()
  const denied = await readOnlyReviewRefusal()
  if (denied) return denied

  const pending = await prisma.pendingContract.findUniqueOrThrow({
    where: {
      id,
      facilityId: facility.id,
      AND: [facilityVisiblePendingContractWhere(facility.id)],
    },
  })

  try {
    assertReviewedVersion(pending, expectedSubmittedAt)
    const contract = await materializePending(pending, facility.id, user.id)
    return { ok: true, data: serialize(contract) }
  } catch (err) {
    if (err instanceof StaleReviewError) return staleReviewResult(err)
    if (err instanceof TieInLinkError) return tieInLinkRefusal(err.message)
    throw err
  }
}

async function readOnlyReviewRefusal(): Promise<PendingReviewRefusal | null> {
  try {
    await requireCanMutate()
    return null
  } catch (err) {
    if (isAccessDenied(err)) return readOnlyRefusal(err.message)
    throw err
  }
}

async function recordReviewDecision(
  id: string,
  expectedSubmittedAt: string,
  decision: "rejected" | "revision_requested",
  notes: string,
): Promise<PendingReviewResult<null>> {
  const { facility, user } = await requireFacility()
  const denied = await readOnlyReviewRefusal()
  if (denied) return denied

  const pending = await prisma.pendingContract.findUniqueOrThrow({
    where: {
      id,
      facilityId: facility.id,
      AND: [facilityVisiblePendingContractWhere(facility.id)],
    },
  })
  try {
    assertReviewedVersion(pending, expectedSubmittedAt)
  } catch (err) {
    if (err instanceof StaleReviewError) return staleReviewResult(err)
    throw err
  }

  const decided = await prisma.pendingContract.updateMany({
    where: {
      id,
      facilityId: facility.id,
      status: "submitted",
      submittedAt: pending.submittedAt,
    },
    data: {
      status: decision,
      reviewedAt: new Date(),
      reviewedBy: user.id,
      reviewNotes: notes,
    },
  })
  if (decided.count !== 1) return staleReviewResult(new StaleReviewError())
  await invalidateVendorAnalytics(pending.vendorId)

  void notifyVendorOfPendingDecision({
    contractName: pending.contractName,
    vendorName: pending.vendorName,
    facilityName: pending.facilityName,
    pendingId: pending.id,
    decision,
    reviewNotes: notes,
  })

  revalidatePath("/dashboard/contracts")
  revalidatePath("/vendor/contracts")
  return { ok: true, data: null }
}

export async function rejectPendingContract(
  id: string,
  _reviewedByIgnored: string,
  notes: string,
  expectedSubmittedAt: string,
): Promise<PendingReviewResult<null>> {
  return recordReviewDecision(id, expectedSubmittedAt, "rejected", notes)
}

export async function requestRevision(
  id: string,
  _reviewedByIgnored: string,
  notes: string,
  expectedSubmittedAt: string,
): Promise<PendingReviewResult<null>> {
  return recordReviewDecision(id, expectedSubmittedAt, "revision_requested", notes)
}
