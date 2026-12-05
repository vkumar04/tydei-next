"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import type { ImportableContractExtract } from "@/lib/ai/contract-extract-mapper"
import {
  normalizeAIRebateValueChecked,
  subOnePercentRebateMessage,
  rejectedRebateValueMessage,
} from "@/lib/contracts/rebate-value-normalize"
import {
  buildEquipmentContributionSchedule,
  describeDroppedTerm,
  describeUnknownTypeTerm,
  extractedEvaluationPeriod,
  extractedTermScope,
  prepareExtractedTerms,
  resolveScopeLabel,
} from "@/lib/ai/extracted-terms"
import { resolveCategoryName } from "@/lib/categories/resolve"
import {
  buildCustomAmortizationEntries,
  customScheduleBalanceProblem,
} from "@/lib/contracts/custom-capital-schedule"
import {
  findOrCreateVendorByName,
  toContractType,
  toPerfPeriod,
  toRebateType,
  toSafeDate,
} from "./shared"
import { normalizeContractNumber } from "@/lib/contracts/contract-number"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { recomputeCaseSupplyContractStatus } from "@/lib/case-costing/recompute-supply"
import {
  invalidateContractAnalytics,
  invalidateFacilitiesAnalytics,
  invalidateVendorAnalytics,
} from "@/lib/actions/analytics/_cache"
import { rematchVendorCogForVendors } from "@/lib/cog/vendor-cog-recompute"
import { RECOMPUTE_FAILURE_REASON } from "@/lib/contracts/recompute/failure-reason"

export type IngestContractInput = {
  extracted: ImportableContractExtract
  sourceFilename?: string
  s3Key?: string
}

type RecomputeStepFailure = { step: string; reason: string }

export type IngestContractResult =
  | { ok: true; contractId: string; name: string; warnings: string[] }
  | { ok: false; error: string; name: string }

export async function ingestExtractedContracts(
  items: IngestContractInput[],
): Promise<{
  created: number
  failed: number
  results: IngestContractResult[]
  recomputeFailures: RecomputeStepFailure[]
}> {
  const session = await requireFacility()
  await requireCanMutate()
  const facilityId = session.facility.id
  const userId = session.user.id

  const results: IngestContractResult[] = []
  const createdVendorIds = new Set<string>()
  const createdContractIds: string[] = []
  const createdContractIdsWithTerms: string[] = []

  for (const item of items) {
    const { extracted, sourceFilename } = item
    const displayName =
      extracted.contractName ||
      sourceFilename?.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ") ||
      "Untitled Contract"

    try {
      const vendorId = await findOrCreateVendorByName(extracted.vendorName, { facilityId })

      const today = new Date()
      const inOneYear = new Date(
        today.getFullYear() + 1,
        today.getMonth(),
        today.getDate(),
      )
      const effectiveDate = toSafeDate(extracted.effectiveDate, today)
      const expirationDate = toSafeDate(extracted.expirationDate, inOneYear)

      const variablePayPeriodNote =
        (extracted.terms ?? [])
          .filter((t) => t.hasVariablePayPeriods && t.payPeriodDetail)
          .map((t) => `[${t.termName}] ${t.payPeriodDetail}`)
          .join(" | ") || null

      const prepared = prepareExtractedTerms(extracted.terms)
      const warnings: string[] = [
        ...prepared.dropped.map(describeDroppedTerm),
        ...prepared.unknownTypeTerms.map(describeUnknownTypeTerm),
      ]

      const scopedTerms: Array<{
        term: (typeof prepared.rebateTerms)[number]
        appliesTo: string
        categories: string[]
      }> = []
      for (const term of prepared.rebateTerms) {
        const scope = extractedTermScope(term.appliesTo, {
          vendorName: extracted.vendorName,
        })
        let categories: string[] = []
        if (scope.appliesTo === "specific_category") {
          categories = Array.from(
            new Set(
              await resolveScopeLabel(
                scope.scopeLabel ?? "",
                (candidate) => resolveCategoryName(candidate, { facilityId }),
                { vendorName: extracted.vendorName },
              ),
            ),
          )
          if (categories.length === 0) {
            throw new Error(
              `Term "${term.termName}" is limited to ${scope.scopeLabel ? `"${scope.scopeLabel}"` : "a specific category"}, which matches none of your categories. Create this contract from New Contract, where you can choose the category.`,
            )
          }
        }
        scopedTerms.push({ term, appliesTo: scope.appliesTo, categories })
      }

      const cadence =
        extracted.tieInDetails?.paymentCadence ??
        (extracted as { paymentCadence?: string | null }).paymentCadence ??
        null
      const equipmentSchedule =
        prepared.equipmentTerms.length > 0
          ? buildEquipmentContributionSchedule({
              term: prepared.equipmentTerms[0]!,
              paymentCadence: cadence,
              termMonths: extracted.tieInDetails?.payoffPeriodMonths ?? null,
              capitalCost: extracted.tieInDetails?.capitalEquipmentValue ?? null,
            })
          : null
      if (equipmentSchedule) {
        warnings.push(
          `"${equipmentSchedule.termName}" is an equipment contribution schedule: its ${equipmentSchedule.rows.length} amounts were saved to the capital schedule, not as rebate tiers.`,
          ...equipmentSchedule.warnings,
        )
      } else if (prepared.equipmentTerms.length > 0) {
        warnings.push(
          `"${prepared.equipmentTerms[0]!.termName}" looks like an equipment contribution schedule but carries no amounts. Enter it on the contract's capital item.`,
        )
      }
      for (const extra of prepared.equipmentTerms.slice(1)) {
        warnings.push(
          `"${extra.termName}" is a second equipment schedule and was not saved. Enter it on the contract's capital item.`,
        )
      }
      const capitalValue =
        extracted.tieInDetails?.capitalEquipmentValue &&
        extracted.tieInDetails.capitalEquipmentValue > 0
          ? extracted.tieInDetails.capitalEquipmentValue
          : (equipmentSchedule?.total ?? 0)
      const capitalInterestRate =
        extracted.tieInDetails?.interestRatePercent != null
          ? extracted.tieInDetails.interestRatePercent / 100
          : null
      const capitalDownPayment = extracted.tieInDetails?.downPayment ?? 0
      const scheduleStepMonths =
        equipmentSchedule?.cadence === "annual"
          ? 12
          : equipmentSchedule?.cadence === "semi_annual"
            ? 6
            : equipmentSchedule?.cadence === "quarterly"
              ? 3
              : 1
      const financedCapital = Math.max(0, capitalValue - capitalDownPayment)
      let customEntries = equipmentSchedule
        ? buildCustomAmortizationEntries({
            financedPrincipal: financedCapital,
            annualInterestRate: capitalInterestRate ?? 0,
            cadence: equipmentSchedule.cadence,
            rows: equipmentSchedule.rows,
          })
        : []
      const scheduleBalanceProblem = customScheduleBalanceProblem(customEntries, financedCapital, {
        annualInterestRate: capitalInterestRate,
      })
      if (scheduleBalanceProblem) {
        warnings.push(
          `The equipment contribution schedule was not saved, so the contract uses an even split: ${scheduleBalanceProblem} Enter the per-period amounts on the contract's capital item.`,
        )
        customEntries = []
      }

      const perfPeriodCounts = new Map<string, number>()
      for (const t of prepared.rebateTerms) {
        const p = extractedEvaluationPeriod(t)
        if (p) perfPeriodCounts.set(p, (perfPeriodCounts.get(p) ?? 0) + 1)
      }
      let modalPerformancePeriod: ReturnType<typeof toPerfPeriod> = null
      let modalPerfN = 0
      for (const [v, n] of perfPeriodCounts) {
        if (n > modalPerfN) {
          modalPerformancePeriod = v as NonNullable<
            ReturnType<typeof toPerfPeriod>
          >
          modalPerfN = n
        }
      }

      const contract = await prisma.contract.create({
        data: {
          name: displayName,
          contractNumber: normalizeContractNumber(extracted.contractId),
          vendorId,
          facilityId,
          division: extracted.vendorDivision?.trim() || null,
          contractType: equipmentSchedule
            ? extracted.contractType === "capital"
              ? "capital"
              : "tie_in"
            : toContractType(extracted.contractType),
          ...(customEntries.length > 0
            ? {
                amortizationShape: "custom" as const,
                amortizationRows: {
                  create: customEntries.map((e) => ({
                    periodNumber: e.periodNumber,
                    openingBalance: e.openingBalance.toFixed(2),
                    interestCharge: e.interestCharge.toFixed(2),
                    principalDue: e.principalDue.toFixed(2),
                    amortizationDue: e.amortizationDue.toFixed(2),
                    closingBalance: e.closingBalance.toFixed(2),
                  })),
                },
              }
            : {}),
          status: "active",
          effectiveDate,
          expirationDate,
          totalValue:
            extracted.totalValue ?? extracted.tieInDetails?.capitalEquipmentValue ?? 0,
          description:
            extracted.specialConditions && extracted.specialConditions.length > 0
              ? extracted.specialConditions.join(" · ")
              : null,
          notes: variablePayPeriodNote,
          performancePeriod: modalPerformancePeriod ?? "monthly",
          rebatePayPeriod: toPerfPeriod(extracted.rebatePayPeriod) ?? "quarterly",
          isGrouped: extracted.isGroupedContract ?? false,
          isMultiFacility:
            (extracted.facilities && extracted.facilities.length > 1) ?? false,
          createdById: userId,
          contractFacilities: {
            create: [{ facilityId }],
          },
          ...(capitalValue > 0
            ? {
                capitalLineItems: {
                  create: [
                    {
                      description: "Capital equipment (AI-extracted)",
                      contractTotal: capitalValue,
                      initialSales: capitalDownPayment,
                      interestRate: capitalInterestRate,
                      termMonths: equipmentSchedule
                        ? equipmentSchedule.rows.length * scheduleStepMonths
                        : (extracted.tieInDetails?.payoffPeriodMonths ?? null),
                      paymentType: customEntries.length > 0 ? "variable" : "fixed",
                      paymentCadence:
                        equipmentSchedule?.cadence ??
                        extracted.tieInDetails?.paymentCadence ??
                        "monthly",
                    },
                  ],
                },
              }
            : {}),
          ...(scopedTerms.length > 0
            ? {
                terms: {
                  create: scopedTerms.map(({ term, appliesTo, categories }) => ({
                    termName: term.termName,
                    termType: term.mappedTermType,
                    appliesTo,
                    ...(categories.length > 0 ? { categories } : {}),
                    effectiveStart: toSafeDate(term.effectiveFrom, effectiveDate),
                    effectiveEnd: toSafeDate(term.effectiveTo, expirationDate),
                    evaluationPeriod: extractedEvaluationPeriod(term) ?? "annual",
                    paymentTiming:
                      term.paymentTiming ??
                      extractedEvaluationPeriod(term) ??
                      extracted.rebatePayPeriod ??
                      "quarterly",
                    ...(term.tiers && term.tiers.length > 0
                      ? {
                          tiers: {
                            create: term.tiers.map((tier) => {
                              const rebateType = toRebateType(tier.rebateType)
                              const checked = normalizeAIRebateValueChecked(
                                rebateType,
                                tier.rebateValue,
                              )
                              if (checked.rejected !== null) {
                                warnings.push(
                                  rejectedRebateValueMessage(
                                    term.termName,
                                    tier.tierNumber,
                                    checked.rejected,
                                  ),
                                )
                              }
                              if (checked.subOnePercent !== null) {
                                warnings.push(
                                  subOnePercentRebateMessage(
                                    term.termName,
                                    tier.tierNumber,
                                    checked.subOnePercent,
                                  ),
                                )
                              }
                              return {
                                tierNumber: tier.tierNumber ?? 1,
                                spendMin: tier.spendMin ?? 0,
                                spendMax: tier.spendMax ?? null,
                                volumeMin: tier.volumeMin ?? null,
                                volumeMax: tier.volumeMax ?? null,
                                marketShareMin: tier.marketShareMin ?? null,
                                marketShareMax: tier.marketShareMax ?? null,
                                rebateType,
                                rebateValue: checked.value,
                              }
                            }),
                          },
                        }
                      : {}),
                  })),
                },
              }
            : {}),
        },
        select: { id: true, name: true },
      })

      createdVendorIds.add(vendorId)
      createdContractIds.push(contract.id)
      if (scopedTerms.length > 0) createdContractIdsWithTerms.push(contract.id)

      await logAudit({
        userId,
        action: "contract.imported_via_mass_upload",
        entityType: "contract",
        entityId: contract.id,
        metadata: {
          vendorName: extracted.vendorName,
          sourceFilename: sourceFilename ?? null,
          ...(warnings.length > 0 ? { warnings } : {}),
        },
      })

      results.push({
        ok: true,
        contractId: contract.id,
        name: contract.name,
        warnings: Array.from(new Set(warnings)),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error("[ingestExtractedContracts] failure:", err)
      results.push({ ok: false, error: message.slice(0, 4000), name: displayName })
    }
  }

  const recomputeFailures: RecomputeStepFailure[] = []
  if (createdContractIds.length > 0) {
    for (const vendorId of createdVendorIds) {
      try {
        await recomputeMatchStatusesForVendor(prisma, { vendorId, facilityId })
      } catch (err) {
        console.error("[ingestExtractedContracts] facility COG re-match failed", err, {
          vendorId,
          facilityId,
        })
        recomputeFailures.push({
          step: `facility-cog-rematch (vendor ${vendorId})`,
          reason: RECOMPUTE_FAILURE_REASON,
        })
      }
    }
    recomputeFailures.push(
      ...(await rematchVendorCogForVendors(createdVendorIds, {
        action: "ingestExtractedContracts",
      })),
    )
    try {
      const accrualReport = await recomputeAccrualsAfterCogChange([facilityId], createdVendorIds, {
        includeContractIds: createdContractIdsWithTerms,
      })
      recomputeFailures.push(...accrualRecomputeWarnings(accrualReport))
    } catch (err) {
      console.error("[ingestExtractedContracts] accrual recompute failed", err, { facilityId })
      recomputeFailures.push({
        step: "accrual-recompute",
        reason: RECOMPUTE_FAILURE_REASON,
      })
    }
    try {
      await recomputeCaseSupplyContractStatus(prisma, facilityId)
    } catch (err) {
      console.warn(
        `[ingestExtractedContracts] recomputeCaseSupplyContractStatus(${facilityId}) failed:`,
        err,
      )
    }
    try {
      await invalidateFacilitiesAnalytics([facilityId])
      for (const contractId of createdContractIds) await invalidateContractAnalytics(contractId)
      for (const vendorId of createdVendorIds) await invalidateVendorAnalytics(vendorId)
    } catch (err) {
      console.warn("[ingestExtractedContracts] analytics invalidation failed:", err)
    }
    revalidatePath("/dashboard/cog-data")
  }

  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard")

  const created = results.filter((r) => r.ok).length
  const failed = results.length - created
  return serialize({ created, failed, results, recomputeFailures })
}
