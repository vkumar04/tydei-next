import { prisma } from "@/lib/db"
import { raiseStatementTimeout } from "@/lib/db-statement-timeout"

export interface PopulateCarveOutResult {
  termsFound: number
  productsLinked: number
  carveOutSkuCount: number
}

export type CarveOutConfirmationReason = "uniform_rate" | "matches_tier_rate"

export interface CarveOutNeedsConfirmation {
  reasons: CarveOutConfirmationReason[]
  rate: number
  carveOutSkuCount: number
  pricedSkuCount: number
  matchingTier: { termName: string; tierNumber: number } | null
}

export interface EnsureCarveOutTermResult {
  created: boolean
  termId: string | null
  carveOutSkuCount: number
  needsConfirmation: CarveOutNeedsConfirmation | null
}

export interface CarveOutRateGroup {
  rate: number | null
  count: number
}

export interface OtherTermTierRate {
  termName: string
  tierNumber: number
  rate: number
}

const RATE_EPSILON = 0.000001

export function assessCarveOutFromPricing(
  groups: readonly CarveOutRateGroup[],
  otherTermTierRates: readonly OtherTermTierRate[],
): CarveOutNeedsConfirmation | null {
  const carved = groups.filter((g) => g.rate !== null && g.rate > 0 && g.count > 0)
  const carveOutSkuCount = carved.reduce((s, g) => s + g.count, 0)
  if (carveOutSkuCount === 0) return null
  const pricedSkuCount = groups.reduce((s, g) => s + g.count, 0)
  const distinctRates: number[] = []
  for (const g of carved) {
    const rate = g.rate as number
    if (!distinctRates.some((r) => Math.abs(r - rate) < RATE_EPSILON)) distinctRates.push(rate)
  }
  if (distinctRates.length !== 1) return null
  const rate = distinctRates[0]!
  const reasons: CarveOutConfirmationReason[] = []
  if (carveOutSkuCount === pricedSkuCount) reasons.push("uniform_rate")
  const matching = otherTermTierRates.find((t) => Math.abs(t.rate - rate) < RATE_EPSILON)
  if (matching) reasons.push("matches_tier_rate")
  if (reasons.length === 0) return null
  return {
    reasons,
    rate,
    carveOutSkuCount,
    pricedSkuCount,
    matchingTier: matching
      ? { termName: matching.termName, tierNumber: matching.tierNumber }
      : null,
  }
}

export async function loadCarveOutAssessment(
  contractId: string,
): Promise<CarveOutNeedsConfirmation | null> {
  const [groups, otherTerms] = await Promise.all([
    prisma.contractPricing.groupBy({
      by: ["carveOutPercent"],
      where: { contractId },
      _count: { _all: true },
    }),
    prisma.contractTerm.findMany({
      where: { contractId, termType: { not: "carve_out" } },
      select: {
        termName: true,
        tiers: { select: { tierNumber: true, rebateType: true, rebateValue: true } },
      },
    }),
  ])
  return assessCarveOutFromPricing(
    groups.map((g) => ({
      rate: g.carveOutPercent === null ? null : Number(g.carveOutPercent),
      count: g._count._all,
    })),
    otherTerms.flatMap((t) =>
      t.tiers
        .filter((tier) => tier.rebateType === "percent_of_spend")
        .map((tier) => ({
          termName: t.termName,
          tierNumber: tier.tierNumber,
          rate: Number(tier.rebateValue),
        })),
    ),
  )
}

export async function ensureCarveOutTermFromPricing(
  contractId: string,
  options: { confirmed?: boolean } = {},
): Promise<EnsureCarveOutTermResult> {
  const carveOutSkuCount = await prisma.contractPricing.count({
    where: { contractId, carveOutPercent: { not: null, gt: 0 } },
  })

  if (carveOutSkuCount === 0) {
    return { created: false, termId: null, carveOutSkuCount: 0, needsConfirmation: null }
  }

  const existing = await prisma.contractTerm.findFirst({
    where: { contractId, termType: "carve_out" },
    select: { id: true },
  })
  if (existing) {
    return {
      created: false,
      termId: existing.id,
      carveOutSkuCount,
      needsConfirmation: null,
    }
  }

  if (!options.confirmed) {
    const needsConfirmation = await loadCarveOutAssessment(contractId)
    if (needsConfirmation) {
      return { created: false, termId: null, carveOutSkuCount, needsConfirmation }
    }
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

  return { created: true, termId: term.id, carveOutSkuCount, needsConfirmation: null }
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
