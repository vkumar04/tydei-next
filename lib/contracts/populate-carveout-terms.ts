import { prisma } from "@/lib/db"
import { raiseStatementTimeout } from "@/lib/db-statement-timeout"
import { TERM_DELETED_AUDIT_ACTION } from "@/lib/contracts/term-audit"

export interface PopulateCarveOutResult {
  termsFound: number
  productsLinked: number
  carveOutSkuCount: number
}

export interface EnsureCarveOutTermResult {
  created: boolean
  termId: string | null
  carveOutSkuCount: number
  carveOutTermDeletedAt?: Date
}

export async function lastDeletedCarveOutTermAt(contractId: string): Promise<Date | null> {
  const row = await prisma.auditLog.findFirst({
    where: {
      action: TERM_DELETED_AUDIT_ACTION,
      entityType: "contractTerm",
      AND: [
        { metadata: { path: ["contractId"], equals: contractId } },
        { metadata: { path: ["before", "termType"], equals: "carve_out" } },
      ],
    },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  })
  return row?.createdAt ?? null
}

export async function ensureCarveOutTermFromPricing(
  contractId: string,
): Promise<EnsureCarveOutTermResult> {
  const carveOutSkuCount = await prisma.contractPricing.count({
    where: { contractId, carveOutPercent: { not: null, gt: 0 } },
  })

  if (carveOutSkuCount === 0) {
    return { created: false, termId: null, carveOutSkuCount: 0 }
  }

  const existing = await prisma.contractTerm.findFirst({
    where: { contractId, termType: "carve_out" },
    select: { id: true },
  })
  if (existing) {
    return { created: false, termId: existing.id, carveOutSkuCount }
  }

  const deletedAt = await lastDeletedCarveOutTermAt(contractId)
  if (deletedAt) {
    return { created: false, termId: null, carveOutSkuCount, carveOutTermDeletedAt: deletedAt }
  }

  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
    select: { effectiveDate: true, expirationDate: true },
  })
  const effectiveStart =
    contract?.effectiveDate ?? new Date(Date.UTC(1970, 0, 1))
  const effectiveEnd =
    contract?.expirationDate ?? new Date(Date.UTC(9999, 11, 31))

  const term = await prisma.contractTerm.create({
    data: {
      contractId,
      termName: "Carve-Out (from pricing file)",
      termType: "carve_out",
      appliesTo: "specific_items",
      effectiveStart,
      effectiveEnd,
    },
    select: { id: true },
  })

  return { created: true, termId: term.id, carveOutSkuCount }
}

export async function populateCarveOutTermsForContract(
  contractId: string,
): Promise<PopulateCarveOutResult> {
  const terms = await prisma.contractTerm.findMany({
    where: { contractId, termType: "carve_out" },
    select: { id: true },
  })

  if (terms.length === 0) {
    return { termsFound: 0, productsLinked: 0, carveOutSkuCount: 0 }
  }

  const carveOutRows = await prisma.contractPricing.findMany({
    where: {
      contractId,
      carveOutPercent: { not: null, gt: 0 },
    },
    select: {
      vendorItemNo: true,
      description: true,
      unitPrice: true,
    },
  })

  if (carveOutRows.length === 0) {
    return {
      termsFound: terms.length,
      productsLinked: 0,
      carveOutSkuCount: 0,
    }
  }

  let totalLinked = 0
  const BATCH = 1000
  for (const term of terms) {
    await prisma.$transaction(
      async (tx) => {
        await raiseStatementTimeout(tx)
        await tx.contractTermProduct.deleteMany({
          where: { termId: term.id },
        })
        for (let i = 0; i < carveOutRows.length; i += BATCH) {
          const batch = carveOutRows.slice(i, i + BATCH)
          const result = await tx.contractTermProduct.createMany({
            data: batch.map((p) => ({
              termId: term.id,
              vendorItemNo: p.vendorItemNo,
              productDescription: p.description ?? null,
              contractPrice: p.unitPrice,
            })),
          })
          totalLinked += result.count
        }
        await tx.contractTerm.update({
          where: { id: term.id },
          data: { appliesTo: "specific_items" },
        })
      },
      { maxWait: 30_000, timeout: 120_000 },
    )
  }

  return {
    termsFound: terms.length,
    productsLinked: totalLinked,
    carveOutSkuCount: carveOutRows.length,
  }
}
