"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import {
  deriveSurgeons,
  type CaseForDerivation,
  type Surgeon,
} from "@/lib/case-costing/surgeon-derivation"
import {
  computeFacilityAverages,
  type CaseForAverages,
  type FacilityAverages,
} from "@/lib/case-costing/facility-averages"
import { classifyPayorClass } from "@/lib/case-costing/payor-mix"
import {
  buildCptRateSchedule,
  resolveCaseReimbursement,
} from "@/lib/case-costing/cpt-rate-map"

export async function getSurgeonScorecardsForFacility(): Promise<Surgeon[]> {
  const { facility, user } = await requireFacility()

  const [cases, payorContracts] = await Promise.all([
    prisma.case.findMany({
      where: { facilityId: facility.id },
      select: {
        surgeonName: true,
        primaryCptCode: true,
        payorClass: true,
        totalSpend: true,
        totalReimbursement: true,
        dateOfSurgery: true,
        procedures: { select: { cptCode: true } },
      },
    }),
    prisma.payorContract.findMany({
      where: { facilityId: facility.id, status: "active" },
      select: { cptRates: true },
    }),
  ])

  const cptRateSchedule = buildCptRateSchedule(payorContracts)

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
          primaryCptCode: c.primaryCptCode,
          procedureCptCodes: c.procedures.map((p) => p.cptCode),
        },
        cptRateSchedule,
        c.dateOfSurgery,
      ),
      payorType: classifyPayorClass(c.payorClass),
    }))

  const surgeons = deriveSurgeons({ cases: input })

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

export async function getFacilityAveragesForFacility(): Promise<FacilityAverages> {
  const { facility, user } = await requireFacility()

  const [cases, payorContracts] = await Promise.all([
    prisma.case.findMany({
      where: { facilityId: facility.id },
      select: {
        totalSpend: true,
        totalReimbursement: true,
        primaryCptCode: true,
        dateOfSurgery: true,
        procedures: { select: { cptCode: true } },
      },
    }),
    prisma.payorContract.findMany({
      where: { facilityId: facility.id, status: "active" },
      select: { cptRates: true },
    }),
  ])

  const cptRateSchedule = buildCptRateSchedule(payorContracts)

  const input: CaseForAverages[] = cases.map((c) => ({
    totalSpend: Number(c.totalSpend),
    totalReimbursement: resolveCaseReimbursement(
      {
        storedReimbursement: Number(c.totalReimbursement),
        primaryCptCode: c.primaryCptCode,
        procedureCptCodes: c.procedures.map((p) => p.cptCode),
      },
      cptRateSchedule,
      c.dateOfSurgery,
    ),
    timeInOrMinutes: null,
  }))

  const averages = computeFacilityAverages({ cases: input })

  await logAudit({
    userId: user.id,
    action: "case_costing.facility_averages_viewed",
    entityType: "facility",
    entityId: facility.id,
    metadata: { caseCount: input.length },
  })

  return serialize(averages)
}
