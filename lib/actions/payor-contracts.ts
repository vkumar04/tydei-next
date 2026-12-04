"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { resolveCaseReimbursement } from "@/lib/case-costing/cpt-rate-map"
import { casesCompatibleWithPayorContract } from "@/lib/case-costing/payor-compatibility"
import {
  loadPayorContractRateSchedule,
  payorRateEligibleWhere,
} from "@/lib/case-costing/payor-rate-schedule"
import {
  effectivePayorContractStatus,
  isPayorContractInForce,
  payorContractTermContains,
} from "@/lib/case-costing/payor-contract-term"
import {
  isPricedCase,
  pricedCaseMargin,
  reimbursementBasisCounts,
} from "@/lib/case-costing/priced-margin"
import {
  parseMultiProcedureRule,
  type MultiProcedureRule,
} from "@/lib/case-costing/multi-procedure-rule"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

export interface FacilityPayorContract {
  id: string
  payorName: string
  payorType: string
  contractNumber: string
  effectiveDate: string
  expirationDate: string
  status: string
  inTermToday: boolean
  cptRates: { cptCode: string; description?: string; rate: number }[]
  multiProcedureRule: MultiProcedureRule | null
  implantPassthrough: boolean
  implantMarkup: number
}

export async function getFacilityPayorContracts(): Promise<FacilityPayorContract[]> {
  const { facility } = await requireFacility()

  const contracts = await prisma.payorContract.findMany({
    where: payorRateEligibleWhere(facility.id),
    select: {
      id: true,
      payorName: true,
      payorType: true,
      contractNumber: true,
      effectiveDate: true,
      expirationDate: true,
      status: true,
      cptRates: true,
      multiProcedureRule: true,
      implantPassthrough: true,
      implantMarkup: true,
    },
    orderBy: { payorName: "asc" },
  })
  const today = new Date()

  return serialize(
    contracts.map((c) => ({
      id: c.id,
      payorName: c.payorName,
      payorType: c.payorType,
      contractNumber: c.contractNumber,
      effectiveDate: c.effectiveDate.toISOString(),
      expirationDate: c.expirationDate.toISOString(),
      status: effectivePayorContractStatus(c, today),
      inTermToday: isPayorContractInForce(c, today),
      cptRates: (c.cptRates as { cptCode: string; description?: string; rate: number }[]) ?? [],
      multiProcedureRule: parseMultiProcedureRule(c.multiProcedureRule),
      implantPassthrough: c.implantPassthrough,
      implantMarkup: Number(c.implantMarkup),
    }))
  )
}

export async function calculatePayorMargins(input: {
  facilityId?: string
  payorContractId: string
  surgeonName?: string | null
  procedureCpt?: string | null
  dateFrom?: string | null
  dateTo?: string | null
  matchedOnly?: boolean
  sortBy?: "matchedFirst" | "marginDesc" | "marginAsc" | "spendDesc" | "date"
  limit?: number
}) {
  const { facility } = await requireFacility()

  const caseWhere = {
    facilityId: facility.id,
    ...(input.surgeonName
      ? { surgeonName: insensitiveContains(input.surgeonName) }
      : {}),
    ...(input.procedureCpt
      ? {
          OR: [
            { primaryCptCode: input.procedureCpt },
            { procedures: { some: { cptCode: input.procedureCpt } } },
          ],
        }
      : {}),
    ...(input.dateFrom || input.dateTo
      ? {
          dateOfSurgery: {
            ...(input.dateFrom && { gte: new Date(input.dateFrom) }),
            ...(input.dateTo && { lte: new Date(input.dateTo) }),
          },
        }
      : {}),
  }

  const [loaded, facilityCases] = await Promise.all([
    loadPayorContractRateSchedule(facility.id, input.payorContractId),
    prisma.case.findMany({ where: caseWhere, include: { procedures: true } }),
  ])
  if (!loaded) throw new Error(
      "calculatePayorMargins: payor contract not found or not rate-eligible (only active and expired contracts price cases)",
    )
  const { contract, schedule: rateSchedule, facilityContracts } = loaded
  const compatible = casesCompatibleWithPayorContract(contract.id, facilityContracts)
  const cases = facilityCases.filter(
    (c) =>
      compatible({ payorClass: c.payorClass, payorContractId: c.payorContractId }) &&
      payorContractTermContains(contract, c.dateOfSurgery),
  )

  const allCaseMargins = cases.map((c) => {
    const spend = Number(c.totalSpend)

    const resolved = resolveCaseReimbursement(
      {
        storedReimbursement: Number(c.totalReimbursement),
        payorClass: c.payorClass,
        payorContractId: c.payorContractId,
        primaryCptCode: c.primaryCptCode,
        procedureCptCodes: c.procedures.map((p) => p.cptCode),
      },
      rateSchedule,
      c.dateOfSurgery,
    )
    const reimbursement = resolved.amount
    const matched = isPricedCase({ totalReimbursement: reimbursement })

    return {
      caseId: c.id,
      caseNumber: c.caseNumber,
      surgeonName: c.surgeonName,
      primaryCptCode: c.primaryCptCode,
      dateOfSurgery: c.dateOfSurgery,
      spend,
      estimatedReimbursement: reimbursement,
      margin: reimbursement - spend,
      marginPercent: matched ? ((reimbursement - spend) / reimbursement) * 100 : null,
      matched,
      reimbursementBasis: resolved.basis,
    }
  })
  const margin = pricedCaseMargin(
    allCaseMargins.map((c) => ({
      totalSpend: c.spend,
      totalReimbursement: c.estimatedReimbursement,
      reimbursementBasis: c.reimbursementBasis,
    })),
  )
  const basisCounts = reimbursementBasisCounts(
    allCaseMargins.map((c) => ({
      totalReimbursement: c.estimatedReimbursement,
      reimbursementBasis: c.reimbursementBasis,
    })),
  )

  const filtered = input.matchedOnly
    ? allCaseMargins.filter((c) => c.matched)
    : allCaseMargins

  const sortBy = input.sortBy ?? "matchedFirst"
  filtered.sort((a, b) => {
    switch (sortBy) {
      case "marginDesc":
        return b.margin - a.margin
      case "marginAsc":
        return a.margin - b.margin
      case "spendDesc":
        return b.spend - a.spend
      case "date":
        return (
          new Date(b.dateOfSurgery).getTime() -
          new Date(a.dateOfSurgery).getTime()
        )
      case "matchedFirst":
      default:
        if (a.matched !== b.matched) return a.matched ? -1 : 1
        if (b.margin !== a.margin) return b.margin - a.margin
        return b.spend - a.spend
    }
  })

  const limit = input.limit ?? 500
  return serialize({
    payorName: contract.payorName,
    totalCases: margin.caseCount,
    pricedCases: margin.pricedCaseCount,
    totalSpend: allCaseMargins.reduce((s, c) => s + c.spend, 0),
    pricedSpend: margin.pricedSpend,
    totalEstimatedReimbursement: margin.pricedReimbursement,
    totalMargin: margin.pricedMargin,
    avgMarginPercent: margin.marginPct,
    contractedReimbursement: margin.split.contractedReimbursement,
    estimatedReimbursement: margin.split.estimatedReimbursement,
    estimatedCases: margin.split.estimatedCaseCount,
    contractedMarginPercent: margin.split.contractedMarginPct,
    basisCounts,
    caseMargins: filtered.slice(0, limit),
  })
}
