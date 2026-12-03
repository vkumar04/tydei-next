"use server"

import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { invalidateFacilitiesAnalytics } from "@/lib/actions/analytics/_cache"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import {
  bulkImportSchema,
  type BulkImportInput,
} from "@/lib/validators/cog-records"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { resolveVendorIdsBulk } from "@/lib/vendors/resolve"
import { resolveCategoryNamesBulk, isPlaceholderCategory } from "@/lib/categories/resolve"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsCoveringVendorsWhere } from "@/lib/contracts/contract-vendor-ids"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractParticipatingFacilityIds } from "@/lib/contracts/contract-facility-scope"

const STATS_ID_CHUNK = 5000

const BATCH_SIZE = 500

export async function bulkImportCOGRecords(input: BulkImportInput) {
  const session = await requireFacility()
  await requireCanMutate()
  const data = bulkImportSchema.parse(input)
  const t0 = Date.now()
  console.info(
    `[bulkImportCOGRecords] start: ${data.records.length} records, facility=${session.facility.id}`,
  )

  try {
    const affectedFacilityIds = new Set<string>([session.facility.id])
    const result = await runBulkImport(session, data, affectedFacilityIds)
    await invalidateFacilitiesAnalytics(affectedFacilityIds)
    console.info(
      `[bulkImportCOGRecords] done in ${Date.now() - t0}ms — imported=${"imported" in result ? result.imported : "?"}`,
    )
    return result
  } catch (err) {
    console.error("[bulkImportCOGRecords]", err, {
      facilityId: session.facility.id,
      totalRecords: data.records.length,
      elapsedMs: Date.now() - t0,
    })
    throw err
  }
}

async function runBulkImport(
  session: Awaited<ReturnType<typeof requireFacility>>,
  data: BulkImportInput,
  affectedFacilityIds: Set<string>,
) {
  const importStartedAt = new Date()
  const overwrittenIds = new Set<string>()
  let imported = 0
  let overwritten = 0
  let skipped = 0
  let errors = 0

  const unmatchedNames = data.records
    .filter((r) => !r.vendorId && r.vendorName && r.vendorName.trim())
    .map((r) => r.vendorName!.trim())
  const nameToId = await resolveVendorIdsBulk(unmatchedNames, {
    facilityId: session.facility.id,
  })

  const resolveVendorId = (record: (typeof data.records)[number]) => {
    if (record.vendorId) return record.vendorId
    if (record.vendorName) {
      const id = nameToId.get(record.vendorName.trim().toLowerCase())
      if (id) return id
    }
    return record.vendorId
  }

  const itemsNeedingCategory = Array.from(
    new Set(
      data.records
        .filter((r) => !r.category && r.vendorItemNo)
        .map((r) => r.vendorItemNo!),
    ),
  )
  const benchmarkCategoryByItem = new Map<string, string>()
  if (itemsNeedingCategory.length > 0) {
    const PG_IN_CHUNK = 5000
    for (let i = 0; i < itemsNeedingCategory.length; i += PG_IN_CHUNK) {
      const chunk = itemsNeedingCategory.slice(i, i + PG_IN_CHUNK)
      const benchmarks = await prisma.productBenchmark.findMany({
        where: { vendorItemNo: { in: chunk } },
        select: { vendorItemNo: true, category: true },
      })
      for (const b of benchmarks) {
        if (b.category) benchmarkCategoryByItem.set(b.vendorItemNo, b.category)
      }
    }
  }

  const allRawCategories: Array<string | null | undefined> = [
    ...data.records.map((r) => r.category),
    ...benchmarkCategoryByItem.values(),
  ]
  const canonicalCategoryMap = await resolveCategoryNamesBulk(
    allRawCategories,
    { facilityId: session.facility.id },
  )
  const canonicalize = (raw: string | null | undefined): string | null => {
    if (!raw || isPlaceholderCategory(raw)) return null
    const key = normalizeCategoryKey(raw)
    return canonicalCategoryMap.get(key) ?? (raw.trim() || null)
  }

  const resolveCategory = (record: (typeof data.records)[number]) => {
    if (record.category) return canonicalize(record.category)
    if (record.vendorItemNo) {
      const inferred = benchmarkCategoryByItem.get(record.vendorItemNo)
      if (inferred) return canonicalize(inferred)
    }
    return null
  }

  const toCreateData = (record: (typeof data.records)[number]) => ({
    facilityId: session.facility.id,
    vendorId: resolveVendorId(record),
    vendorName: record.vendorName,
    inventoryNumber: record.inventoryNumber,
    inventoryDescription: record.inventoryDescription,
    vendorItemNo: record.vendorItemNo,
    manufacturerNo: record.manufacturerNo,
    poNumber: record.poNumber,
    unitCost: record.unitCost,
    extendedPrice: record.extendedPrice ?? (record.unitCost * (record.quantity ?? 1)),
    quantity: record.quantity,
    transactionDate: new Date(record.transactionDate),
    category: resolveCategory(record),
    createdBy: session.user.id,
  })

  for (let i = 0; i < data.records.length; i += BATCH_SIZE) {
    const batch = data.records.slice(i, i + BATCH_SIZE)

    try {
      if (data.duplicateStrategy === "keep_both") {
        const result = await prisma.cOGRecord.createMany({
          data: batch.map(toCreateData),
        })
        imported += result.count
        continue
      }

      const existing = await prisma.cOGRecord.findMany({
        where: {
          facilityId: session.facility.id,
          OR: batch.map((r) => ({
            AND: [
              { inventoryNumber: r.inventoryNumber },
              { transactionDate: new Date(r.transactionDate) },
              ...(r.vendorItemNo ? [{ vendorItemNo: r.vendorItemNo }] : []),
            ],
          })),
        },
        select: {
          id: true,
          inventoryNumber: true,
          transactionDate: true,
          vendorItemNo: true,
        },
      })

      const existingKey = (inv: string, date: string, vItem: string | null) =>
        `${inv}|${date}|${vItem ?? ""}`
      const existingMap = new Map(
        existing.map((e) => [
          existingKey(
            e.inventoryNumber,
            e.transactionDate.toISOString().slice(0, 10),
            e.vendorItemNo,
          ),
          e.id,
        ]),
      )

      const newRecords: (typeof batch) = []
      const toOverwrite: { id: string; record: (typeof batch)[number] }[] = []

      for (const record of batch) {
        const key = existingKey(
          record.inventoryNumber,
          new Date(record.transactionDate).toISOString().slice(0, 10),
          record.vendorItemNo ?? null,
        )
        const existingId = existingMap.get(key)

        if (existingId) {
          if (data.duplicateStrategy === "skip") {
            skipped++
          } else {
            toOverwrite.push({ id: existingId, record })
          }
        } else {
          newRecords.push(record)
        }
      }

      if (toOverwrite.length > 0) {
        try {
          await prisma.$transaction(
            toOverwrite.map(({ id, record }) =>
              // auth-scope-scanner-skip: id is sourced from the
              prisma.cOGRecord.update({
                where: { id },
                data: {
                  vendorId: resolveVendorId(record),
                  vendorName: record.vendorName,
                  inventoryDescription: record.inventoryDescription,
                  manufacturerNo: record.manufacturerNo,
                  unitCost: record.unitCost,
                  extendedPrice: record.extendedPrice,
                  quantity: record.quantity,
                  category: resolveCategory(record),
                },
              }),
            ),
          )
          overwritten += toOverwrite.length
          for (const { id } of toOverwrite) overwrittenIds.add(id)
        } catch (err) {
          console.error("[bulkImportCOGRecords] batch update failed", {
            error: err,
            batchSize: toOverwrite.length,
            sample: toOverwrite.slice(0, 2).map(({ record }) => ({
              vendorName: record.vendorName,
              vendorItemNo: record.vendorItemNo,
              inventoryNumber: record.inventoryNumber,
              transactionDate: record.transactionDate,
            })),
          })
          errors += toOverwrite.length
        }
      }

      if (newRecords.length > 0) {
        const result = await prisma.cOGRecord.createMany({
          data: newRecords.map(toCreateData),
        })
        imported += result.count
      }
    } catch (err) {
      console.error("[bulkImportCOGRecords] batch failed", {
        error: err,
        batchSize: batch.length,
        sample: batch.slice(0, 2).map((record) => ({
          vendorName: record.vendorName,
          vendorItemNo: record.vendorItemNo,
          inventoryNumber: record.inventoryNumber,
          transactionDate: record.transactionDate,
        })),
      })
      errors += batch.length
    }
  }

  await logAudit({
    userId: session.user.id,
    action: "cog.imported",
    entityType: "cogRecord",
    metadata: { imported, overwritten, skipped, errors, totalRecords: data.records.length },
  })

  const recomputeFailures: { step: string; reason: string }[] = []
  if (imported + overwritten > 0) {
    const vendorIds = new Set<string>()
    for (const record of data.records) {
      const vid = resolveVendorId(record)
      if (vid) vendorIds.add(vid)
    }

    if (vendorIds.size > 0) {
      const { recomputeMatchStatusesForVendor } = await import(
        "@/lib/cog/recompute"
      )
      for (const vendorId of vendorIds) {
        try {
          await recomputeMatchStatusesForVendor(prisma, {
            vendorId,
            facilityId: session.facility.id,
          })
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err)
          console.error(
            "[bulkImportCOGRecords] recomputeMatchStatusesForVendor failed",
            err,
            { facilityId: session.facility.id, vendorId },
          )
          recomputeFailures.push({
            step: `match-statuses (vendor ${vendorId})`,
            reason,
          })
        }
      }
      try {
        const contractsWithCategory = await prisma.contract.findMany({
          where: {
            facilityId: session.facility.id,
            productCategoryId: { not: null },
            AND: [contractsCoveringVendorsWhere(vendorIds)],
          },
          select: { id: true, productCategory: { select: { name: true } } },
        })
        for (const c of contractsWithCategory) {
          if (!c.productCategory?.name) continue
          await prisma.cOGRecord.updateMany({
            where: {
              facilityId: session.facility.id,
              contractId: c.id,
              category: null,
            },
            data: { category: c.productCategory.name },
          })
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        console.error(
          "[bulkImportCOGRecords] category backfill from Contract.productCategory failed",
          err,
          { facilityId: session.facility.id },
        )
        recomputeFailures.push({
          step: "category-backfill (contract-level)",
          reason,
        })
      }

      try {
        const { recomputeCaseSupplyContractStatus } = await import(
          "@/lib/case-costing/recompute-supply"
        )
        await recomputeCaseSupplyContractStatus(prisma, session.facility.id)
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        console.error(
          "[bulkImportCOGRecords] recomputeCaseSupplyContractStatus failed",
          err,
          { facilityId: session.facility.id },
        )
        recomputeFailures.push({
          step: "case-supply-contract-status",
          reason,
        })
      }

      const {
        refreshContractMetricsForVendor,
        recomputeShortfallLedgersForContracts,
      } = await import("@/lib/contracts/refresh-metrics-for-vendor")
      const refreshedContractIds = new Set<string>()
      for (const vendorId of vendorIds) {
        try {
          const refresh = await refreshContractMetricsForVendor({
            vendorId,
            facilityId: session.facility.id,
            shortfallLedger: false,
            skipContractIds: refreshedContractIds,
          })
          for (const f of refresh.failures) {
            recomputeFailures.push({
              step: `${f.step} (${f.contractId})`,
              reason: f.reason,
            })
          }
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err)
          console.error(
            "[bulkImportCOGRecords] refreshContractMetricsForVendor failed",
            err,
            { facilityId: session.facility.id, vendorId },
          )
          recomputeFailures.push({
            step: `refresh-metrics (vendor ${vendorId})`,
            reason,
          })
        }
      }

      const { recomputeAccrualForContractWithFacility } = await import(
        "@/lib/contracts/recompute/accrual-engine"
      )
      let affectedContracts: {
        id: string
        name: string | null
        contractType: string
        facilityId: string | null
        contractFacilities: { facilityId: string }[]
      }[] = []
      try {
        affectedContracts = await prisma.contract.findMany({
          where: {
            ...engineEligibleContractWhere(),
            AND: [
              contractsOwnedByFacility(session.facility.id),
              contractsCoveringVendorsWhere(vendorIds),
            ],
          },
          select: {
            id: true,
            name: true,
            contractType: true,
            facilityId: true,
            contractFacilities: { select: { facilityId: true } },
          },
        })
        for (const contract of affectedContracts) {
          for (const id of contractParticipatingFacilityIds(contract)) {
            affectedFacilityIds.add(id)
          }
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        console.error(
          "[bulkImportCOGRecords] failed to load contracts for accrual fan-out",
          err,
          { facilityId: session.facility.id },
        )
        recomputeFailures.push({
          step: "accrual-recompute (contract lookup)",
          reason,
        })
      }
      for (const contract of affectedContracts) {
        try {
          await recomputeAccrualForContractWithFacility(
            contract.id,
            session.facility.id,
          )
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err)
          console.error(
            "[bulkImportCOGRecords] recomputeAccrualForContract failed",
            err,
            {
              facilityId: session.facility.id,
              contractId: contract.id,
              contractName: contract.name,
            },
          )
          recomputeFailures.push({
            step: `accrual-recompute (${contract.name ?? contract.id})`,
            reason,
          })
        }
      }
      for (const f of await recomputeShortfallLedgersForContracts(
        affectedContracts,
        session.facility.id,
      )) {
        recomputeFailures.push({ step: `${f.step} (${f.contractId})`, reason: f.reason })
      }

      const facilityIdForAlerts = session.facility.id
      const userIdForAlerts = session.user.id
      void import("@/lib/alerts/synthesize-persist")
        .then(({ runAlertSynthesisForFacility }) =>
          runAlertSynthesisForFacility(facilityIdForAlerts, {
            auditUserId: userIdForAlerts,
          }),
        )
        .catch((err) => {
          console.error(
            "[bulkImportCOGRecords] runAlertSynthesisForFacility failed",
            err,
            { facilityId: facilityIdForAlerts },
          )
        })
    }
  }

  const facilityId = session.facility.id
  const statsScopes: Prisma.COGRecordWhereInput[] = [
    { createdBy: session.user.id, createdAt: { gte: importStartedAt } },
  ]
  const overwrittenIdList = [...overwrittenIds]
  for (let i = 0; i < overwrittenIdList.length; i += STATS_ID_CHUNK) {
    statsScopes.push({
      id: { in: overwrittenIdList.slice(i, i + STATS_ID_CHUNK) },
      createdAt: { lt: importStartedAt },
    })
  }
  let totalForFile = 0
  let matchedCount = 0
  let onContractCount = 0
  for (const scope of statsScopes) {
    const where = { facilityId, ...scope }
    const [total, matched, onContract] = await Promise.all([
      prisma.cOGRecord.count({ where }),
      prisma.cOGRecord.count({
        where: { ...where, matchStatus: { not: "pending" } },
      }),
      prisma.cOGRecord.count({
        where: { ...where, matchStatus: { in: ["on_contract", "price_variance"] } },
      }),
    ])
    totalForFile += total
    matchedCount += matched
    onContractCount += onContract
  }

  return serialize({
    imported,
    overwritten,
    skipped,
    errors,
    matched: matchedCount,
    onContract: onContractCount,
    unmatched: Math.max(0, totalForFile - matchedCount),
    onContractRate: totalForFile > 0 ? onContractCount / totalForFile : 0,
    recomputeFailures,
  })
}
