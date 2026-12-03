"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { resolveCaseReimbursement } from "@/lib/case-costing/cpt-rate-map"
import {
  loadPayorContractRateSchedule,
  payorRateEligibleWhere,
} from "@/lib/case-costing/payor-rate-schedule"
import { casesCompatibleWithPayorContract } from "@/lib/case-costing/payor-compatibility"
import { effectivePayorContractStatus } from "@/lib/case-costing/payor-contract-term"

export interface PayorContractOption {
  id: string
  label: string
}

export interface PayorContractMarginSummary {
  payorContractId: string
  payorName: string
  totalCases: number
  cptMatched: number
  estReimbursement: number
  totalSpend: number
  matchedSpend: number
  totalMargin: number
  unmatchedCases: number
  unmatchedSpend: number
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
  const cases = facilityCases.filter((c) =>
    compatible({ payorClass: c.payorClass, payorContractId: c.payorContractId }),
  )

  let cptMatched = 0
  let estReimbursement = 0
  let totalSpend = 0
  let matchedSpend = 0
  for (const c of cases) {
    const spend = Number(c.totalSpend ?? 0)
    totalSpend += spend
    const reimbursement = resolveCaseReimbursement(
      {
        storedReimbursement: Number(c.totalReimbursement ?? 0),
        payorClass: c.payorClass,
        payorContractId: c.payorContractId,
        primaryCptCode: c.primaryCptCode,
        procedureCptCodes: c.procedures.map((p) => p.cptCode),
      },
      schedule,
      new Date(c.dateOfSurgery),
    )
    if (reimbursement > 0) {
      cptMatched++
      estReimbursement += reimbursement
      matchedSpend += spend
    }
  }

  return {
    payorContractId: contract.id,
    payorName: contract.payorName,
    totalCases: cases.length,
    cptMatched,
    estReimbursement,
    totalSpend,
    matchedSpend,
    totalMargin: estReimbursement - matchedSpend,
    unmatchedCases: cases.length - cptMatched,
    unmatchedSpend: totalSpend - matchedSpend,
  }
}
