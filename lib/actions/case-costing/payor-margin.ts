"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import {
  lookupReimbursement,
  type PayorCptRate,
} from "@/lib/case-costing/reimbursement-lookup"
import {
  normalizePayorCptRates,
  type StoredPayorRate,
} from "@/lib/case-costing/payor-rate-normalize"
import {
  loadPayorContractRateSchedule,
  payorRateEligibleWhere,
} from "@/lib/case-costing/payor-rate-schedule"
import { casesCompatibleWithPayorContract } from "@/lib/case-costing/payor-compatibility"
import {
  effectivePayorContractStatus,
  payorContractTermContains,
} from "@/lib/case-costing/payor-contract-term"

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
  const { contract, facilityContracts } = loaded

  const rates: PayorCptRate[] = normalizePayorCptRates(
    contract.cptRates as StoredPayorRate[] | null,
    String(contract.payorType),
  )

  const facilityCases = await prisma.case.findMany({
    where: { facilityId: facility.id },
    select: {
      id: true,
      payorClass: true,
      payorContractId: true,
      primaryCptCode: true,
      dateOfSurgery: true,
      totalSpend: true,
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
    const caseDate = new Date(c.dateOfSurgery)
    if (!payorContractTermContains(contract, caseDate)) continue
    const lookup = lookupReimbursement(
      {
        primaryCptCode: c.primaryCptCode,
        payorType: String(contract.payorType),
        dateOfSurgery: caseDate,
      },
      rates,
    )
    if (
      (lookup.source === "exact" || lookup.source === "cpt_only") &&
      lookup.reimbursement > 0
    ) {
      cptMatched++
      estReimbursement += lookup.reimbursement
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
