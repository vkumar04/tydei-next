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
    where: { facilityId: facility.id, status: "active" },
    select: { id: true, payorName: true, contractNumber: true },
    orderBy: [{ payorName: "asc" }, { contractNumber: "asc" }],
  })
  return rows.map((r) => ({
    id: r.id,
    label: `${r.payorName} — ${r.contractNumber}`,
  }))
}


export async function getPayorContractMarginSummary(
  payorContractId: string,
): Promise<PayorContractMarginSummary | null> {
  const { facility } = await requireFacility()

  const contract = await prisma.payorContract.findFirst({
    where: { id: payorContractId, facilityId: facility.id },
    select: {
      id: true,
      payorName: true,
      payorType: true,
      cptRates: true,
    },
  })
  if (!contract) return null

  const rates: PayorCptRate[] = normalizePayorCptRates(
    contract.cptRates as StoredPayorRate[] | null,
    String(contract.payorType),
  )

  const cases = await prisma.case.findMany({
    where: { facilityId: facility.id },
    select: {
      id: true,
      primaryCptCode: true,
      dateOfSurgery: true,
      totalSpend: true,
    },
  })

  let cptMatched = 0
  let estReimbursement = 0
  let totalSpend = 0
  let matchedSpend = 0
  for (const c of cases) {
    const spend = Number(c.totalSpend ?? 0)
    totalSpend += spend
    const lookup = lookupReimbursement(
      {
        primaryCptCode: c.primaryCptCode,
        payorType: String(contract.payorType),
        dateOfSurgery: new Date(c.dateOfSurgery),
      },
      rates,
    )
    if (lookup.source !== "not_found" && lookup.reimbursement > 0) {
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
