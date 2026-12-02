"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
  computeCapitalROI,
  type CapitalROIResult,
} from "@/lib/financial-analysis/roi"
import {
  adjustNPVForClauseRisk,
  type AdjustedNPV,
  type ClauseFindingForRisk,
} from "@/lib/financial-analysis/clause-risk-adjustment"
import {
  buildFinancialAnalysisNarrative,
  type AnalysisNarrative,
} from "@/lib/financial-analysis/narrative"
import { analyzePDFContract } from "@/lib/prospective-analysis/pdf-clause-analyzer"

export interface AnalyzeCapitalContractInput {
  contractId: string
  discountRate: number
  taxRate: number
  annualSpend: number
  rebateRate: number
  growthRatePerYear: number
  marketDeclineRate: number
  payUpfront: boolean
}

export interface AnalyzeCapitalContractResult {
  roi: CapitalROIResult
  narrative: AnalysisNarrative
  riskAdjustedNPV: AdjustedNPV | null
}

function contractYears(effective: Date, expiration: Date): number {
  const ms = expiration.getTime() - effective.getTime()
  if (!Number.isFinite(ms) || ms <= 0) return 1
  const years = ms / (365.25 * 24 * 60 * 60 * 1000)
  return Math.max(1, Math.round(years))
}

function toClauseFindingsForRisk(
  findings: Array<{
    category: string
    found: boolean
    riskLevel: "low" | "medium" | "high"
    favorability: "facility" | "neutral" | "vendor"
  }>,
): ClauseFindingForRisk[] {
  return findings.map((f) => ({
    category: f.category,
    found: f.found,
    riskLevel: f.riskLevel,
    favorability: f.favorability,
    findingId: f.category,
  }))
}

export async function analyzeCapitalContract(
  input: AnalyzeCapitalContractInput,
): Promise<AnalyzeCapitalContractResult> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: {
      id: true,
      name: true,
      totalValue: true,
      effectiveDate: true,
      expirationDate: true,
      vendor: { select: { name: true } },
      documents: {
        where: { indexStatus: "indexed" },
        select: {
          id: true,
          pages: {
            select: { text: true },
            orderBy: { pageNumber: "asc" },
          },
        },
      },
    },
  })

  const capitalCost = Number(contract.totalValue ?? 0)
  const years = contractYears(contract.effectiveDate, contract.expirationDate)

  const roi = computeCapitalROI({
    capitalCost,
    years,
    discountRate: input.discountRate,
    payUpfront: input.payUpfront,
    taxRate: input.taxRate,
    annualSpend: input.annualSpend,
    rebateRate: input.rebateRate,
    growthRatePerYear: input.growthRatePerYear,
    marketDeclineRate: input.marketDeclineRate,
  })

  let riskAdjustedNPV: AdjustedNPV | null = null
  const pdfText = contract.documents
    .flatMap((d) => d.pages.map((p) => p.text))
    .join("\n\n")
  if (pdfText.length > 0) {
    const analysis = analyzePDFContract(pdfText)
    const hasAnyFound = analysis.findings.some((f) => f.found)
    if (hasAnyFound) {
      const findings = toClauseFindingsForRisk(analysis.findings)
      riskAdjustedNPV = adjustNPVForClauseRisk(roi.npv, findings)
    }
  }

  const narrative = buildFinancialAnalysisNarrative({
    contractName: contract.name,
    vendorName: contract.vendor?.name ?? "Unknown vendor",
    capitalCost,
    years,
    npv: roi.npv,
    irr: roi.irr,
    discountRate: input.discountRate,
    totalRebate: roi.totalRebate,
    totalTaxSavings: roi.totalTaxSavings,
    totalOpportunityCost: roi.totalOpportunityCost,
    riskAdjustedNPV: riskAdjustedNPV?.riskAdjustedNPV ?? null,
    clauseRiskAdjustmentPercent:
      riskAdjustedNPV?.totalAdjustmentPercent ?? null,
  })

  return serialize({
    roi,
    narrative,
    riskAdjustedNPV,
  })
}
