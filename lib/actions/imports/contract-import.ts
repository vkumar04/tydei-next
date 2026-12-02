"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import type { ImportableContractExtract } from "@/lib/ai/contract-extract-mapper"
import { normalizeAIRebateValue } from "@/lib/contracts/rebate-value-normalize"
import {
  findOrCreateVendorByName,
  toContractType,
  toPerfPeriod,
  toTermType,
  toRebateType,
  toSafeDate,
} from "./shared"
import { normalizeContractNumber } from "@/lib/contracts/contract-number"

export type IngestContractInput = {
  extracted: ImportableContractExtract
  sourceFilename?: string
  s3Key?: string
}

export type IngestContractResult =
  | { ok: true; contractId: string; name: string }
  | { ok: false; error: string; name: string }

export async function ingestExtractedContracts(
  items: IngestContractInput[],
): Promise<{
  created: number
  failed: number
  results: IngestContractResult[]
}> {
  const session = await requireFacility()
  await requireCanMutate()
  const facilityId = session.facility.id
  const userId = session.user.id

  const results: IngestContractResult[] = []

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

      const perfPeriodCounts = new Map<string, number>()
      for (const t of extracted.terms ?? []) {
        const p = toPerfPeriod(t.performancePeriod)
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
          contractType: toContractType(extracted.contractType),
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
          ...(extracted.tieInDetails?.capitalEquipmentValue &&
          extracted.tieInDetails.capitalEquipmentValue > 0
            ? {
                capitalLineItems: {
                  create: [
                    {
                      description: "Capital equipment (AI-extracted)",
                      contractTotal: extracted.tieInDetails.capitalEquipmentValue,
                      initialSales: extracted.tieInDetails.downPayment ?? 0,
                      interestRate:
                        extracted.tieInDetails.interestRatePercent != null
                          ? extracted.tieInDetails.interestRatePercent / 100
                          : null,
                      termMonths: extracted.tieInDetails.payoffPeriodMonths ?? null,
                      paymentCadence:
                        extracted.tieInDetails.paymentCadence ?? "monthly",
                    },
                  ],
                },
              }
            : {}),
          ...(extracted.terms && extracted.terms.length > 0
            ? {
                terms: {
                  create: extracted.terms.map((term) => ({
                    termName: term.termName,
                    termType: toTermType(term.termType),
                    effectiveStart: toSafeDate(term.effectiveFrom, effectiveDate),
                    effectiveEnd: toSafeDate(term.effectiveTo, expirationDate),
                    evaluationPeriod: term.performancePeriod ?? "annual",
                    paymentTiming:
                      term.paymentTiming ??
                      term.performancePeriod ??
                      extracted.rebatePayPeriod ??
                      "quarterly",
                    ...(term.tiers && term.tiers.length > 0
                      ? {
                          tiers: {
                            create: term.tiers.map((tier) => {
                              const rebateType = toRebateType(tier.rebateType)
                              return {
                                tierNumber: tier.tierNumber ?? 1,
                                spendMin: tier.spendMin ?? 0,
                                spendMax: tier.spendMax ?? null,
                                volumeMin: tier.volumeMin ?? null,
                                volumeMax: tier.volumeMax ?? null,
                                marketShareMin: tier.marketShareMin ?? null,
                                marketShareMax: tier.marketShareMax ?? null,
                                rebateType,
                                rebateValue: normalizeAIRebateValue(
                                  rebateType,
                                  tier.rebateValue,
                                ),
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

      await logAudit({
        userId,
        action: "contract.imported_via_mass_upload",
        entityType: "contract",
        entityId: contract.id,
        metadata: {
          vendorName: extracted.vendorName,
          sourceFilename: sourceFilename ?? null,
        },
      })

      results.push({ ok: true, contractId: contract.id, name: contract.name })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error("[ingestExtractedContracts] failure:", err)
      results.push({ ok: false, error: message.slice(0, 4000), name: displayName })
    }
  }

  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard")

  const created = results.filter((r) => r.ok).length
  const failed = results.length - created
  return serialize({ created, failed, results })
}
