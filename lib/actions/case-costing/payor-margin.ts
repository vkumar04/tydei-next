"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import {
  pricedCaseFields,
  resolveCaseReimbursement,
} from "@/lib/case-costing/cpt-rate-map"
import {
  loadPayorContractRateSchedule,
  payorRateEligibleWhere,
} from "@/lib/case-costing/payor-rate-schedule"
import { casesCompatibleWithPayorContract } from "@/lib/case-costing/payor-compatibility"
import {
  effectivePayorContractStatus,
  payorContractTermContains,
} from "@/lib/case-costing/payor-contract-term"
import {
  pricedCaseMargin,
  reimbursementBasisCounts,
  type ReimbursementBasisCounts,
} from "@/lib/case-costing/priced-margin"
import { strandedPayorLinks } from "@/lib/case-costing/stranded-payor-links"

export interface PayorContractOption {
  id: string
  label: string
}

export interface PayorContractMarginSummary {
  payorContractId: string
  payorName: string
  totalCases: number
  pricedCases: number
  estReimbursement: number
  totalSpend: number
  pricedSpend: number
  totalMargin: number
  marginPct: number | null
  unpricedCases: number
  unpricedSpend: number
  linkedOutOfTermCases: number
  contractedReimbursement: number
  estimatedReimbursement: number
  estimatedCases: number
  contractedMarginPct: number | null
  basisCounts: ReimbursementBasisCounts
}

export async function getPayorContractsForFacility(): Promise<
  PayorContractOption[]
> {
  const { facility } = await requireFacility()
  const rows = await prisma.payorContract.findMany({
    where: payorRateEligibleWhere(facility.id),
    select: {
      id: true,
      payorName: true,
      contractNumber: true,
      status: true,
      effectiveDate: true,
      expirationDate: true,
    },
    orderBy: [{ payorName: "asc" }, { contractNumber: "asc" }],
  })
  const today = new Date()
  return rows.map((r) => {
    const status = effectivePayorContractStatus(r, today)
    return {
      id: r.id,
      label:
        status === "active"
          ? `${r.payorName} — ${r.contractNumber}`
          : `${r.payorName} — ${r.contractNumber} (${status})`,
    }
  })
}

export async function getPayorContractMarginSummary(
  payorContractId: string,
): Promise<PayorContractMarginSummary | null> {
  const { facility } = await requireFacility()

  const loaded = await loadPayorContractRateSchedule(facility.id, payorContractId)
  if (!loaded) return null
  const { contract, schedule, facilityContracts } = loaded

  const facilityCases = await prisma.case.findMany({
    where: { facilityId: facility.id },
    select: {
      id: true,
      payorClass: true,
      payorContractId: true,
      primaryCptCode: true,
      dateOfSurgery: true,
      totalSpend: true,
      totalReimbursement: true,
      procedures: { select: { cptCode: true } },
    },
  })
  const compatible = casesCompatibleWithPayorContract(contract.id, facilityContracts)
  const claimed = facilityCases.filter((c) =>
    compatible({ payorClass: c.payorClass, payorContractId: c.payorContractId }),
  )
  const cases = claimed.filter((c) =>
    payorContractTermContains(contract, c.dateOfSurgery),
  )
  const linkedOutOfTermCases =
    strandedPayorLinks(
      contract,
      facilityCases
        .filter((c) => c.payorContractId === contract.id)
        .map((c) => new Date(c.dateOfSurgery)),
    )?.outOfTerm ?? 0

  const basisCases = cases.map((c) => ({
    totalSpend: Number(c.totalSpend ?? 0),
    ...pricedCaseFields(
      resolveCaseReimbursement(
        {
          storedReimbursement: Number(c.totalReimbursement ?? 0),
          payorClass: c.payorClass,
          payorContractId: c.payorContractId,
          primaryCptCode: c.primaryCptCode,
          procedureCptCodes: c.procedures.map((p) => p.cptCode),
        },
        schedule,
        new Date(c.dateOfSurgery),
      ),
    ),
  }))
  const margin = pricedCaseMargin(basisCases)
  const totalSpend = basisCases.reduce((s, c) => s + c.totalSpend, 0)

  return {
    payorContractId: contract.id,
    payorName: contract.payorName,
    totalCases: margin.caseCount,
    pricedCases: margin.pricedCaseCount,
    estReimbursement: margin.pricedReimbursement,
    totalSpend,
    pricedSpend: margin.pricedSpend,
    totalMargin: margin.pricedMargin,
    marginPct: margin.marginPct,
    unpricedCases: margin.caseCount - margin.pricedCaseCount,
    unpricedSpend: totalSpend - margin.pricedSpend,
    linkedOutOfTermCases,
    contractedReimbursement: margin.split.contractedReimbursement,
    estimatedReimbursement: margin.split.estimatedReimbursement,
    estimatedCases: margin.split.estimatedCaseCount,
    contractedMarginPct: margin.split.contractedMarginPct,
    basisCounts: reimbursementBasisCounts(basisCases),
  }
}
