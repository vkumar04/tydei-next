"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import {
  resolveCaseReimbursement,
  scheduleContractName,
} from "@/lib/case-costing/cpt-rate-map"
import { loadPayorRateSchedule } from "@/lib/case-costing/payor-rate-schedule"
import { buildSupplyRebateRuleMap } from "@/lib/actions/case-costing/supply-rebate-rules"
import { applySupplyRebateRule } from "@/lib/case-costing/attribute-surgeon-rebates"
import { isPricedCase, pricedCaseMargin } from "@/lib/case-costing/priced-margin"
import type { ReimbursementBasis } from "@/lib/case-costing/reimbursement-basis"

export interface TrueMarginProcedureRow {
  procedureId: string
  procedureName: string
  caseNumber: string
  totalRevenue: number
  revenueBasis: ReimbursementBasis
  revenueContractName: string | null
  directCost: number
  rebateAllocation: number
  effectiveCost: number
  standardMargin: number
  trueMargin: number
  standardMarginPercent: number | null
  trueMarginPercent: number | null
  marginImprovementPercent: number | null
}

export interface TrueMarginVendorRow {
  vendorId: string
  vendorName: string
  totalSpend: number
  earnedRebate: number
}

export interface TrueMarginSummary {
  totalRevenue: number
  totalDirectCost: number
  totalRebateAllocation: number
  totalEffectiveCost: number
  standardMargin: number
  trueMargin: number
  standardMarginPercent: number | null
  trueMarginPercent: number | null
  marginImprovementPercent: number | null
  caseCount: number
  pricedCaseCount: number
  pricedStandardMargin: number
  pricedTrueMargin: number
  contractedRevenue: number
  estimatedRevenue: number
  estimatedCaseCount: number
  contractedStandardMarginPercent: number | null
}

export interface TrueMarginReport {
  periodStart: string
  periodEnd: string
  summary: TrueMarginSummary
  procedures: TrueMarginProcedureRow[]
  vendors: TrueMarginVendorRow[]
}

export interface GetTrueMarginReportInput {
  facilityId?: string
  periodStart: string
  periodEnd: string
}

const OFF_CONTRACT_VENDOR_KEY = "__off_contract__"

function parseDateOrThrow(label: string, value: string): Date {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) {
    throw new Error(`getTrueMarginReport: invalid ${label} (${value})`)
  }
  return d
}

function pct(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null
  return (numerator / denominator) * 100
}

export async function getTrueMarginReport(
  input: GetTrueMarginReportInput,
): Promise<TrueMarginReport> {
  const { facility } = await requireFacility()

  const periodStart = parseDateOrThrow("periodStart", input.periodStart)
  const periodEnd = parseDateOrThrow("periodEnd", input.periodEnd)

  const [cases, cptRateSchedule] = await Promise.all([
    prisma.case.findMany({
      where: {
        facilityId: facility.id,
        dateOfSurgery: { gte: periodStart, lte: periodEnd },
      },
      include: {
        supplies: {
          select: {
            extendedCost: true,
            contractId: true,
            isOnContract: true,
            quantity: true,
          },
        },
        procedures: {
          select: { cptCode: true },
        },
      },
      orderBy: { dateOfSurgery: "asc" },
    }),
    loadPayorRateSchedule(facility.id),
  ])

  const contractIds = new Set<string>()
  for (const c of cases) {
    for (const s of c.supplies) {
      if (s.contractId) contractIds.add(s.contractId)
    }
  }

  const contracts =
    contractIds.size === 0
      ? []
      : await prisma.contract.findMany({
          where: { id: { in: Array.from(contractIds) } },
          select: {
            id: true,
            vendorId: true,
            vendor: { select: { id: true, name: true } },
          },
        })

  const contractToVendor = new Map<
    string,
    { vendorId: string; vendorName: string }
  >()
  for (const c of contracts) {
    contractToVendor.set(c.id, {
      vendorId: c.vendor.id,
      vendorName: c.vendor.name,
    })
  }

  interface CaseAggregate {
    caseId: string
    caseNumber: string
    procedureName: string
    totalRevenue: number
    revenueBasis: ReimbursementBasis
    revenueContractName: string | null
    directCost: number
    rebate: number
    vendorSpend: Map<string, number>
  }

  const ruleByContract = await buildSupplyRebateRuleMap(
    facility.id,
    Array.from(contractIds),
  )

  const caseAggMap = new Map<string, CaseAggregate>()
  const vendorSpendTotal = new Map<string, number>()
  const vendorNameMap = new Map<string, string>()
  const vendorRebateMap = new Map<string, number>()

  for (const c of cases) {
    const reimbursement = resolveCaseReimbursement(
      {
        storedReimbursement: Number(c.totalReimbursement),
        payorClass: c.payorClass,
        payorContractId: c.payorContractId,
        primaryCptCode: c.primaryCptCode,
        procedureCptCodes: c.procedures.map((p) => p.cptCode),
      },
      cptRateSchedule,
      c.dateOfSurgery,
    )
    const agg: CaseAggregate = {
      caseId: c.id,
      caseNumber: c.caseNumber,
      procedureName: c.primaryCptCode
        ? `${c.primaryCptCode} — ${c.surgeonName ?? "Unknown"}`
        : `Case ${c.caseNumber}`,
      totalRevenue: reimbursement.amount,
      revenueBasis: reimbursement.basis,
      revenueContractName: scheduleContractName(
        cptRateSchedule,
        reimbursement.payorContractId,
      ),
      directCost: Number(c.totalSpend),
      rebate: 0,
      vendorSpend: new Map(),
    }

    for (const s of c.supplies) {
      const ext = Number(s.extendedCost)
      if (ext <= 0) continue

      let vendorId = OFF_CONTRACT_VENDOR_KEY
      let vendorName = "Off-contract / unknown"
      if (s.contractId) {
        const v = contractToVendor.get(s.contractId)
        if (v) {
          vendorId = v.vendorId
          vendorName = v.vendorName
        }
      }

      agg.vendorSpend.set(vendorId, (agg.vendorSpend.get(vendorId) ?? 0) + ext)
      vendorSpendTotal.set(
        vendorId,
        (vendorSpendTotal.get(vendorId) ?? 0) + ext,
      )
      if (!vendorNameMap.has(vendorId)) vendorNameMap.set(vendorId, vendorName)

      if (s.isOnContract && s.contractId) {
        const rule = ruleByContract.get(s.contractId) ?? { kind: "none" }
        const supplyRebate = applySupplyRebateRule(rule, {
          extendedCost: ext,
          quantity: Number(s.quantity),
        })
        if (supplyRebate > 0) {
          agg.rebate += supplyRebate
          if (vendorId !== OFF_CONTRACT_VENDOR_KEY) {
            vendorRebateMap.set(
              vendorId,
              (vendorRebateMap.get(vendorId) ?? 0) + supplyRebate,
            )
          }
        }
      }
    }

    caseAggMap.set(c.id, agg)
  }

  const procedureRebateAllocation = new Map<string, number>()
  for (const agg of caseAggMap.values()) {
    procedureRebateAllocation.set(agg.caseId, agg.rebate)
  }

  const procedures: TrueMarginProcedureRow[] = []
  let totalRevenue = 0
  let totalDirectCost = 0
  let totalRebateAllocation = 0

  for (const agg of caseAggMap.values()) {
    const rebate = procedureRebateAllocation.get(agg.caseId) ?? 0
    const effectiveCost = Math.max(0, agg.directCost - rebate)
    const standardMargin = agg.totalRevenue - agg.directCost
    const trueMargin = standardMargin + rebate
    const standardMarginPercent = pct(standardMargin, agg.totalRevenue)
    const trueMarginPercent = pct(trueMargin, agg.totalRevenue)
    const marginImprovementPercent =
      standardMarginPercent != null && trueMarginPercent != null
        ? trueMarginPercent - standardMarginPercent
        : null

    procedures.push({
      procedureId: agg.caseId,
      procedureName: agg.procedureName,
      caseNumber: agg.caseNumber,
      totalRevenue: agg.totalRevenue,
      revenueBasis: agg.revenueBasis,
      revenueContractName: agg.revenueContractName,
      directCost: agg.directCost,
      rebateAllocation: rebate,
      effectiveCost,
      standardMargin,
      trueMargin,
      standardMarginPercent,
      trueMarginPercent,
      marginImprovementPercent,
    })

    totalRevenue += agg.totalRevenue
    totalDirectCost += agg.directCost
    totalRebateAllocation += rebate
  }

  procedures.sort((a, b) => b.trueMargin - a.trueMargin)

  const totalEffectiveCost = Math.max(0, totalDirectCost - totalRebateAllocation)
  const summaryStandardMargin = totalRevenue - totalDirectCost
  const summaryTrueMargin = summaryStandardMargin + totalRebateAllocation
  const priced = pricedCaseMargin(
    procedures.map((p) => ({
      totalSpend: p.directCost,
      totalReimbursement: p.totalRevenue,
      reimbursementBasis: p.revenueBasis,
    })),
  )
  const pricedRebateAllocation = procedures.reduce(
    (sum, p) => (isPricedCase({ totalReimbursement: p.totalRevenue }) ? sum + p.rebateAllocation : sum),
    0,
  )
  const summaryStandardPct = priced.marginPct
  const pricedTrueMargin = priced.pricedMargin + pricedRebateAllocation
  const summaryTruePct = pct(pricedTrueMargin, priced.pricedReimbursement)
  const summaryImprovementPct =
    summaryStandardPct != null && summaryTruePct != null
      ? summaryTruePct - summaryStandardPct
      : null

  const vendors: TrueMarginVendorRow[] = Array.from(vendorSpendTotal.entries())
    .filter(([id]) => id !== OFF_CONTRACT_VENDOR_KEY)
    .map(([vendorId, spend]) => ({
      vendorId,
      vendorName: vendorNameMap.get(vendorId) ?? "Unknown vendor",
      totalSpend: spend,
      earnedRebate: vendorRebateMap.get(vendorId) ?? 0,
    }))
    .sort((a, b) => b.earnedRebate - a.earnedRebate)

  return serialize({
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    summary: {
      totalRevenue,
      totalDirectCost,
      totalRebateAllocation,
      totalEffectiveCost,
      standardMargin: summaryStandardMargin,
      trueMargin: summaryTrueMargin,
      standardMarginPercent: summaryStandardPct,
      trueMarginPercent: summaryTruePct,
      marginImprovementPercent: summaryImprovementPct,
      caseCount: priced.caseCount,
      pricedCaseCount: priced.pricedCaseCount,
      pricedStandardMargin: priced.pricedMargin,
      pricedTrueMargin,
      contractedRevenue: priced.split.contractedReimbursement,
      estimatedRevenue: priced.split.estimatedReimbursement,
      estimatedCaseCount: priced.split.estimatedCaseCount,
      contractedStandardMarginPercent: priced.split.contractedMarginPct,
    },
    procedures,
    vendors,
  })
}
