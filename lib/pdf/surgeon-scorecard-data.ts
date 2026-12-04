import { prisma } from "@/lib/db"
import {
  pricedCaseFields,
  resolveCaseReimbursement,
} from "@/lib/case-costing/cpt-rate-map"
import { loadPayorRateSchedule } from "@/lib/case-costing/payor-rate-schedule"
import { casePayorMixClass } from "@/lib/case-costing/payor-compatibility"
import {
  deriveSurgeons,
  type CaseForDerivation,
  type Surgeon,
} from "@/lib/case-costing/surgeon-derivation"
import { pricedCaseMargin, type PricedCaseMargin } from "@/lib/case-costing/priced-margin"

export const UNKNOWN_SURGEON_REPORT_LABEL = "Unknown"

export interface SurgeonScorecardReportData {
  surgeonName: string | null
  totalCases: number
  totalSpend: number
  totalReimbursement: number
  avgCaseCost: number
  margin: PricedCaseMargin
  surgeons: Surgeon[]
}

export async function loadSurgeonScorecardReportData(
  facilityId: string,
  surgeonName?: string,
): Promise<SurgeonScorecardReportData> {
  const [cases, cptRateSchedule] = await Promise.all([
    prisma.case.findMany({
      where: { facilityId, ...(surgeonName ? { surgeonName } : {}) },
      select: {
        surgeonName: true,
        primaryCptCode: true,
        payorClass: true,
        payorContractId: true,
        totalSpend: true,
        totalReimbursement: true,
        dateOfSurgery: true,
        procedures: { select: { cptCode: true } },
      },
    }),
    loadPayorRateSchedule(facilityId),
  ])

  const input: CaseForDerivation[] = cases.map((c) => ({
    surgeonName: c.surgeonName || UNKNOWN_SURGEON_REPORT_LABEL,
    primaryCptCode: c.primaryCptCode,
    totalSpend: Number(c.totalSpend),
    ...pricedCaseFields(
      resolveCaseReimbursement(
        {
          storedReimbursement: Number(c.totalReimbursement),
          payorClass: c.payorClass,
          payorContractId: c.payorContractId,
          primaryCptCode: c.primaryCptCode,
          procedureCptCodes: c.procedures.map((p) => p.cptCode),
        },
        cptRateSchedule,
        c.dateOfSurgery,
      ),
    ),
    payorType: casePayorMixClass(cptRateSchedule.contracts, {
      payorClass: c.payorClass,
      payorContractId: c.payorContractId,
    }),
  }))

  const totalSpend = input.reduce((s, c) => s + c.totalSpend, 0)
  const totalReimbursement = input.reduce((s, c) => s + c.totalReimbursement, 0)

  return {
    surgeonName: surgeonName ?? null,
    totalCases: input.length,
    totalSpend,
    totalReimbursement,
    avgCaseCost: input.length > 0 ? totalSpend / input.length : 0,
    margin: pricedCaseMargin(input),
    surgeons: deriveSurgeons({ cases: input }).sort((a, b) => b.totalSpend - a.totalSpend),
  }
}
