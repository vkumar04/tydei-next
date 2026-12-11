"use server"

import { vendorOwnershipWhere } from "@/lib/actions/contracts-vendor-auth"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import {
  calculateProposalScores,
  type ProposalInput,
  type ProposalScores,
} from "@/lib/prospective-analysis/scoring"
import {
  generateRecommendation,
  type Recommendation,
} from "@/lib/prospective-analysis/recommendation"
import {
  generateDynamicRebateTiers,
  type DynamicRebateTier,
} from "@/lib/prospective-analysis/rebate-tiers"
import {
  compareProposals,
  type ComparisonResult,
} from "@/lib/prospective-analysis/comparison"
import {
  analyzeCOGSpendPatterns,
  type CogPurchase,
  type PricingFileRow,
  type SpendPatternAnalysis,
} from "@/lib/prospective-analysis/cog-spend-analyzer"
import {
  analyzePDFContract,
  type ClauseAnalysis,
} from "@/lib/prospective-analysis/pdf-clause-analyzer"
import {
  analyzePDFContract as analyzePDFContractCanonical,
  type PDFContractAnalysisResult,
  type ContractClause as CanonicalContractClause,
  type UserSide,
  type ContractVariant,
} from "@/lib/contracts/clause-risk-analyzer"
import { extractClauses } from "@/lib/contracts/clause-extractor"
import { computeRebateFromPrismaTiers } from "@/lib/rebates/calculate"
import { normalizeAIRebateValue } from "@/lib/contracts/rebate-value-normalize"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { computeCategoryMarketShare } from "@/lib/contracts/market-share-filter"
import { loadConfirmedCategoryMap } from "@/lib/categories/resolve"
import { insensitiveContains, insensitiveEquals } from "@/lib/db/insensitive-equals"

export type { ProposalScores } from "@/lib/prospective-analysis/scoring"
export type { DynamicRebateTier } from "@/lib/prospective-analysis/rebate-tiers"
export type { Recommendation } from "@/lib/prospective-analysis/recommendation"
export type { ComparisonResult } from "@/lib/prospective-analysis/comparison"
export type { SpendPatternAnalysis } from "@/lib/prospective-analysis/cog-spend-analyzer"
export type { ClauseAnalysis } from "@/lib/prospective-analysis/pdf-clause-analyzer"
export type {
  PDFContractAnalysisResult,
  ContractClause as CanonicalContractClause,
  UserSide,
  ContractVariant,
} from "@/lib/contracts/clause-risk-analyzer"

export interface AnalyzeProposalInput {
  proposedAnnualSpend: number
  currentSpend: number
  priceVsMarket: number
  minimumSpend: number
  proposedRebateRate: number
  termYears: number
  exclusivity: boolean
  marketShareCommitment?: number | null
  minimumSpendIsHighPct: boolean
  priceProtection: boolean
  paymentTermsNet60Or90: boolean
  volumeDiscountAbove5Percent: boolean
}

export interface AnalyzeProposalResult {
  scores: ProposalScores
  recommendation: Recommendation
  dynamicTiers: DynamicRebateTier[]
}

export async function analyzeProposal(
  input: AnalyzeProposalInput,
): Promise<AnalyzeProposalResult> {
  const session = await requireFacility()
  try {
  const scoringInput: ProposalInput = {
    proposedAnnualSpend: input.proposedAnnualSpend,
    currentSpend: input.currentSpend,
    priceVsMarket: input.priceVsMarket,
    minimumSpend: input.minimumSpend,
    proposedRebateRate: input.proposedRebateRate,
    termYears: input.termYears,
    exclusivity: input.exclusivity,
    marketShareCommitment: input.marketShareCommitment ?? null,
    minimumSpendIsHighPct: input.minimumSpendIsHighPct,
    priceProtection: input.priceProtection,
    paymentTermsNet60Or90: input.paymentTermsNet60Or90,
    volumeDiscountAbove5Percent: input.volumeDiscountAbove5Percent,
  }

  const scores = calculateProposalScores(scoringInput)
  const recommendation = generateRecommendation(scores, {
    termYears: input.termYears,
    exclusivity: input.exclusivity,
    marketShareCommitment: input.marketShareCommitment ?? null,
    minimumSpendIsHighPct: input.minimumSpendIsHighPct,
  })
  const dynamicTiers = generateDynamicRebateTiers({
    baselineSpend: input.currentSpend,
    proposedRebateRate: input.proposedRebateRate,
  })

  return serialize({ scores, recommendation, dynamicTiers })
  } catch (err) {
    console.error("[analyzeProposal]", err, {
      facilityId: session.facility.id,
    })
    throw err
  }
}

export async function getVendorCOGPatterns(
  vendorId: string,
): Promise<SpendPatternAnalysis> {
  const { facility } = await requireFacility()
  try {
  const { start: twelveMonthsAgo, end: windowEnd } = getTrailing12MonthWindow()

  const [cogRows, pricingRows, facilityCogRows, confirmedCategoryMap] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        vendorId,
        transactionDate: { gte: twelveMonthsAgo, lte: windowEnd },
      },
      select: {
        transactionDate: true,
        extendedPrice: true,
        quantity: true,
        vendorId: true,
        vendorItemNo: true,
        inventoryDescription: true,
        category: true,
      },
    }),
    prisma.pricingFile.findMany({
      where: {
        facilityId: facility.id,
        vendorId,
      },
      select: {
        vendorItemNo: true,
        contractPrice: true,
      },
    }),
    prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        transactionDate: { gte: twelveMonthsAgo, lte: windowEnd },
      },
      select: {
        vendorId: true,
        category: true,
        extendedPrice: true,
        contractId: true,
      },
    }),
    loadConfirmedCategoryMap(facility.id),
  ])

  const contractIds = Array.from(
    new Set(facilityCogRows.map((r) => r.contractId).filter((v): v is string => !!v)),
  )
  const contractCategoryRows =
    contractIds.length > 0
      ? await prisma.contract.findMany({
          where: { id: { in: contractIds } },
          select: { id: true, productCategory: { select: { name: true } } },
        })
      : []
  const contractCategoryMap = new Map<string, string | null>(
    contractCategoryRows.map((c) => [c.id, c.productCategory?.name ?? null]),
  )

  const purchases: CogPurchase[] = cogRows.map((row) => ({
    transactionDate: row.transactionDate,
    extendedPrice: Number(row.extendedPrice ?? 0),
    quantity: row.quantity,
    vendorId: row.vendorId ?? vendorId,
    vendorItemNo: row.vendorItemNo,
    productDescription: row.inventoryDescription,
    productCategory: row.category,
  }))

  const pricingFile: PricingFileRow[] = pricingRows
    .filter((p) => p.contractPrice !== null && p.contractPrice !== undefined)
    .map((p) => ({
      vendorItemNo: p.vendorItemNo,
      contractPrice: Number(p.contractPrice ?? 0),
    }))

  const categoryShare = computeCategoryMarketShare({
    rows: facilityCogRows,
    contractCategoryMap,
    vendorId,
    confirmedCategoryMap,
  })
  const categoryVendorSpend12Mo = categoryShare.rows.reduce((s, r) => s + r.vendorSpend, 0)
  const categoryTotalSpend12Mo = categoryShare.rows.reduce((s, r) => s + r.categoryTotal, 0)

  const analysis = analyzeCOGSpendPatterns({
    vendorId,
    purchases,
    pricingFile,
    categoryVendorSpend12Mo,
    categoryTotalSpend12Mo,
    referenceDate: windowEnd,
  })

  return serialize(analysis)
  } catch (err) {
    console.error("[getVendorCOGPatterns]", err, {
      facilityId: facility.id,
      vendorId,
    })
    throw err
  }
}

export interface AnalyzeUploadedPDFInput {
  pdfText: string
  fileName?: string
}

export async function analyzeUploadedPDF(
  input: AnalyzeUploadedPDFInput,
): Promise<ClauseAnalysis> {
  const session = await requireFacility()
  try {
  const analysis = analyzePDFContract(input.pdfText)

  await logAudit({
    userId: session.user.id,
    action: "prospective.pdf_analyzed",
    entityType: "pdf_analysis",
    metadata: {
      fileName: input.fileName ?? null,
      textLength: input.pdfText.length,
      overallRiskScore: analysis.overallRiskScore,
      foundCount: analysis.findings.filter((f) => f.found).length,
      missingHighRiskCount: analysis.missingHighRiskCategories.length,
    },
  })

  return serialize(analysis)
  } catch (err) {
    console.error("[analyzeUploadedPDF]", err, {
      facilityId: session.facility.id,
      fileName: input.fileName ?? null,
      textLength: input.pdfText.length,
    })
    throw err
  }
}

export interface AnalyzeUploadedPDFCanonicalInput {
  clauses: CanonicalContractClause[]
  side: UserSide
  contractVariant: ContractVariant
  contractName: string
}

export async function analyzeUploadedPDFCanonical(
  input: AnalyzeUploadedPDFCanonicalInput,
): Promise<PDFContractAnalysisResult> {
  const session = await requireFacility()
  try {
    const result = analyzePDFContractCanonical(
      input.clauses,
      input.side,
      input.contractVariant,
      input.contractName,
    )

    await logAudit({
      userId: session.user.id,
      action: "prospective.pdf_analyzed_canonical",
      entityType: "pdf_analysis",
      metadata: {
        contractName: input.contractName,
        side: input.side,
        contractVariant: input.contractVariant,
        clauseCount: input.clauses.length,
        overallRiskScore: result.overallRiskScore,
        overallRiskLevel: result.overallRiskLevel,
        criticalFlagCount: result.criticalFlags.length,
        missingClauseCount: result.missingClauses.length,
      },
    })

    return serialize(result)
  } catch (err) {
    console.error("[analyzeUploadedPDFCanonical]", err, {
      facilityId: session.facility.id,
      contractName: input.contractName,
      side: input.side,
      contractVariant: input.contractVariant,
      clauseCount: input.clauses.length,
    })
    throw err
  }
}

export interface ExtractAndAnalyzeCanonicalInput {
  pdfText: string
  side: UserSide
  contractVariant: ContractVariant
  contractName: string
}

export interface ExtractAndAnalyzeCanonicalResult {
  analysis: PDFContractAnalysisResult
  extractedClauseCount: number
  truncated: boolean
}

export async function extractAndAnalyzeUploadedPDFCanonical(
  input: ExtractAndAnalyzeCanonicalInput,
): Promise<ExtractAndAnalyzeCanonicalResult> {
  const session = await requireFacility()
  try {
    const extracted = await extractClauses({
      pdfText: input.pdfText,
      contractName: input.contractName,
    })

    const analysis = analyzePDFContractCanonical(
      extracted.clauses,
      input.side,
      input.contractVariant,
      input.contractName,
    )

    await logAudit({
      userId: session.user.id,
      action: "prospective.pdf_extracted_and_analyzed_canonical",
      entityType: "pdf_analysis",
      metadata: {
        contractName: input.contractName,
        side: input.side,
        contractVariant: input.contractVariant,
        textLength: input.pdfText.length,
        extractedClauseCount: extracted.clauses.length,
        truncated: extracted.truncated,
        overallRiskScore: analysis.overallRiskScore,
        overallRiskLevel: analysis.overallRiskLevel,
        criticalFlagCount: analysis.criticalFlags.length,
        missingClauseCount: analysis.missingClauses.length,
      },
    })

    return serialize({
      analysis,
      extractedClauseCount: extracted.clauses.length,
      truncated: extracted.truncated,
    })
  } catch (err) {
    console.error("[extractAndAnalyzeUploadedPDFCanonical]", err, {
      facilityId: session.facility.id,
      contractName: input.contractName,
      side: input.side,
      contractVariant: input.contractVariant,
      textLength: input.pdfText.length,
    })
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`Clause extractor failed: ${reason}`)
  }
}

export async function compareStoredProposals(
  proposalIds: string[],
): Promise<ComparisonResult> {
  await requireFacility()
  void proposalIds
  return serialize(compareProposals([]))
}

export interface LookbackExtractedTier {
  tierNumber: number
  spendMin: number
  rebateValue: number
}

export interface LookbackExistingContract {
  id: string
  name: string
  status: string
  expirationDate: string | null
  annualValue: number | null
  lifetimeEarned: number
  lifetimeSpend: number
  effectiveRatePct: number | null
  topTierRatePct: number | null
}

export interface VendorLookbackComparison {
  vendorId: string | null
  vendorName: string | null
  trailing12moSpend: number
  predicted: {
    tierAchieved: number
    rebatePercent: number
    annualRebate: number
  } | null
  existingContracts: LookbackExistingContract[]
}

export async function getVendorLookbackComparison(input: {
  vendorId?: string | null
  vendorName?: string | null
  extractedTiers: LookbackExtractedTier[]
  rebateMethod?: "cumulative" | "marginal"
}): Promise<VendorLookbackComparison> {
  const { facility } = await requireFacility()
  try {
    let vendor: { id: string; name: string } | null = null
    if (input.vendorId) {
      vendor = await prisma.vendor.findUnique({
        where: { id: input.vendorId },
        select: { id: true, name: true },
      })
    }
    if (!vendor && input.vendorName?.trim()) {
      const raw = input.vendorName.trim()
      vendor = await prisma.vendor.findFirst({
        where: { name: insensitiveEquals(raw) },
        select: { id: true, name: true },
      })
      if (!vendor) {
        const stripped = raw
          .replace(/[,.]?\s*(incorporated|inc|llc|corp(oration)?|co|ltd)\.?$/i, "")
          .trim()
        if (stripped && stripped.toLowerCase() !== raw.toLowerCase()) {
          vendor = await prisma.vendor.findFirst({
            where: { name: insensitiveEquals(stripped) },
            select: { id: true, name: true },
          })
        }
        if (!vendor) {
          const candidates = await prisma.vendor.findMany({
            where: {
              name: insensitiveContains(stripped || raw),
            },
            select: { id: true, name: true },
            take: 2,
          })
          if (candidates.length === 1) vendor = candidates[0]
        }
      }
    }
    if (!vendor) {
      return serialize({
        vendorId: null,
        vendorName: input.vendorName ?? null,
        trailing12moSpend: 0,
        predicted: null,
        existingContracts: [],
      })
    }

    const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()
    const spendAgg = await prisma.cOGRecord.aggregate({
      where: {
        facilityId: facility.id,
        vendorId: vendor.id,
        transactionDate: { gte: windowStart, lte: windowEnd },
      },
      _sum: { extendedPrice: true },
    })
    const trailing12moSpend = Number(spendAgg._sum.extendedPrice ?? 0)

    const tiers = input.extractedTiers
      .filter((t) => Number.isFinite(t.spendMin) && Number.isFinite(t.rebateValue))
      .map((t) => ({
        tierNumber: t.tierNumber,
        spendMin: t.spendMin,
        spendMax: null,
        rebateValue: normalizeAIRebateValue("percent_of_spend", t.rebateValue),
        rebateType: "percent_of_spend" as const,
      }))
      .filter((t) => t.rebateValue > 0)
    const predicted =
      tiers.length > 0 && trailing12moSpend > 0
        ? (() => {
            const r = computeRebateFromPrismaTiers(
              trailing12moSpend,
              tiers as unknown as Parameters<
                typeof computeRebateFromPrismaTiers
              >[1],
              { method: input.rebateMethod ?? "cumulative" },
            )
            return r.tierAchieved > 0
              ? {
                  tierAchieved: r.tierAchieved,
                  rebatePercent: r.rebatePercent,
                  annualRebate: r.rebateEarned,
                }
              : null
          })()
        : null

    const contracts = await prisma.contract.findMany({
      where: {
        AND: [
          contractsOwnedByFacility(facility.id),
          vendorOwnershipWhere(vendor.id),
        ],
      },
      select: {
        id: true,
        name: true,
        status: true,
        expirationDate: true,
        annualValue: true,
        rebates: {
          select: { rebateEarned: true, payPeriodEnd: true },
        },
        terms: {
          select: {
            tiers: { select: { rebateValue: true, rebateType: true } },
          },
        },
      },
      orderBy: { expirationDate: "desc" },
      take: 10,
    })
    const today = new Date()
    const spendMap = new Map<string, number>(
      await Promise.all(
        contracts.map(async (c): Promise<[string, number]> => {
          const closedEnds = c.rebates
            .map((r) => r.payPeriodEnd)
            .filter((d): d is Date => d != null && d.getTime() <= today.getTime())
          const lastClosed =
            closedEnds.length > 0
              ? new Date(Math.max(...closedEnds.map((d) => d.getTime())))
              : null
          const agg = await prisma.cOGRecord.aggregate({
            where: {
              facilityId: facility.id,
              contractId: c.id,
              ...(lastClosed
                ? { transactionDate: { lte: lastClosed } }
                : {}),
            },
            _sum: { extendedPrice: true },
          })
          return [c.id, Number(agg._sum?.extendedPrice ?? 0)]
        }),
      ),
    )

    const existingContracts: LookbackExistingContract[] = contracts.map((c) => {
      const lifetimeEarned = sumEarnedRebatesLifetime(c.rebates)
      const lifetimeSpend = spendMap.get(c.id) ?? 0
      const topTierFraction = c.terms
        .flatMap((t) => t.tiers)
        .filter((t) => t.rebateType === "percent_of_spend")
        .map((t) => Number(t.rebateValue ?? 0))
        .reduce((max, v) => (v > max ? v : max), 0)
      return {
        id: c.id,
        name: c.name,
        status: String(c.status),
        expirationDate: c.expirationDate
          ? c.expirationDate.toISOString()
          : null,
        annualValue: c.annualValue == null ? null : Number(c.annualValue),
        lifetimeEarned,
        lifetimeSpend,
        effectiveRatePct:
          lifetimeSpend > 0 ? (lifetimeEarned / lifetimeSpend) * 100 : null,
        topTierRatePct: topTierFraction > 0 ? topTierFraction * 100 : null,
      }
    })

    return serialize({
      vendorId: vendor.id,
      vendorName: vendor.name,
      trailing12moSpend,
      predicted,
      existingContracts,
    })
  } catch (err) {
    console.error("[getVendorLookbackComparison]", err, {
      facilityId: facility.id,
      vendorId: input.vendorId ?? null,
      vendorName: input.vendorName ?? null,
    })
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`Lookback comparison failed: ${reason}`)
  }
}
