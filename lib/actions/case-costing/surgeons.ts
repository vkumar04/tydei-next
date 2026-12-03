"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import {
  deriveSurgeons,
  type CaseForDerivation,
} from "@/lib/case-costing/surgeon-derivation"
import {
  computeFacilityAverages,
  type CaseForAverages,
  type FacilityAverages,
} from "@/lib/case-costing/facility-averages"
import { casePayorMixClass } from "@/lib/case-costing/payor-compatibility"
import { resolveCaseReimbursement } from "@/lib/case-costing/cpt-rate-map"
import { loadPayorRateSchedule } from "@/lib/case-costing/payor-rate-schedule"
import {
  pricedCaseMargin,
  type PricedCaseCoverage,
  type PricedMarginCase,
  type SurgeonScorecard,
} from "@/lib/case-costing/priced-margin"

export async function getSurgeonScorecardsForFacility(): Promise<SurgeonScorecard[]> {
  const { facility, user } = await requireFacility()

  const [cases, cptRateSchedule] = await Promise.all([
    prisma.case.findMany({
      where: { facilityId: facility.id },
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
    loadPayorRateSchedule(facility.id),
  ])

  const input: CaseForDerivation[] = cases
    .filter((c): c is typeof c & { surgeonName: string } =>
      c.surgeonName !== null && c.surgeonName !== "",
    )
    .map((c) => ({
      surgeonName: c.surgeonName,
      primaryCptCode: c.primaryCptCode,
      totalSpend: Number(c.totalSpend),
      totalReimbursement: resolveCaseReimbursement(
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
      payorType: casePayorMixClass(cptRateSchedule.contracts, {
        payorClass: c.payorClass,
        payorContractId: c.payorContractId,
      }),
    }))

  const casesBySurgeon = new Map<string, PricedMarginCase[]>()
  for (const c of input) {
    const list = casesBySurgeon.get(c.surgeonName)
    if (list) list.push(c)
    else casesBySurgeon.set(c.surgeonName, [c])
  }
  const surgeons = deriveSurgeons({ cases: input }).map((s) => {
    const margin = pricedCaseMargin(casesBySurgeon.get(s.name) ?? [])
    return {
      ...s,
      avgMarginPct: margin.marginPct ?? 0,
      pricedCaseCount: margin.pricedCaseCount,
      pricedSpend: margin.pricedSpend,
    }
  })

  await logAudit({
    userId: user.id,
    action: "case_costing.surgeons_viewed",
    entityType: "facility",
    entityId: facility.id,
    metadata: {
      caseCount: input.length,
      surgeonCount: surgeons.length,
    },
  })

  return serialize(surgeons)
}

export async function getFacilityAveragesForFacility(): Promise<
  FacilityAverages & PricedCaseCoverage
> {
  const { facility, user } = await requireFacility()

  const [cases, cptRateSchedule] = await Promise.all([
    prisma.case.findMany({
      where: { facilityId: facility.id },
      select: {
        totalSpend: true,
        totalReimbursement: true,
        payorClass: true,
        payorContractId: true,
        primaryCptCode: true,
        dateOfSurgery: true,
        procedures: { select: { cptCode: true } },
      },
    }),
    loadPayorRateSchedule(facility.id),
  ])

  const input: CaseForAverages[] = cases.map((c) => ({
    totalSpend: Number(c.totalSpend),
    totalReimbursement: resolveCaseReimbursement(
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
    timeInOrMinutes: null,
  }))

  const margin = pricedCaseMargin(input)
  const averages = {
    ...computeFacilityAverages({ cases: input }),
    avgMarginPct: margin.marginPct ?? 0,
    pricedCaseCount: margin.pricedCaseCount,
    caseCount: margin.caseCount,
  }

  await logAudit({
    userId: user.id,
    action: "case_costing.facility_averages_viewed",
    entityType: "facility",
    entityId: facility.id,
    metadata: { caseCount: input.length },
  })

  return serialize(averages)
}
