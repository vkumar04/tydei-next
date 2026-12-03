"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import {
  computePayorMix,
  type CaseWithPayor,
  type PayorMixSummary,
} from "@/lib/case-costing/payor-mix"
import { casePayorMixClass } from "@/lib/case-costing/payor-compatibility"
import { loadPayorRateSchedule } from "@/lib/case-costing/payor-rate-schedule"
import {
  pricedCaseFields,
  resolveCaseReimbursement,
} from "@/lib/case-costing/cpt-rate-map"

export async function getFacilityPayorMix(): Promise<PayorMixSummary> {
  const { facility, user } = await requireFacility()

  const [cases, schedule] = await Promise.all([
    prisma.case.findMany({
      where: { facilityId: facility.id },
      select: {
        payorClass: true,
        payorContractId: true,
        primaryCptCode: true,
        dateOfSurgery: true,
        totalReimbursement: true,
        procedures: { select: { cptCode: true } },
      },
    }),
    loadPayorRateSchedule(facility.id),
  ])

  const input: CaseWithPayor[] = cases.map((c) => ({
    payorType: casePayorMixClass(schedule.contracts, {
      payorClass: c.payorClass,
      payorContractId: c.payorContractId,
    }),
    ...pricedCaseFields(
      resolveCaseReimbursement(
        {
          storedReimbursement: Number(c.totalReimbursement),
          payorClass: c.payorClass,
          payorContractId: c.payorContractId,
          primaryCptCode: c.primaryCptCode,
          procedureCptCodes: c.procedures.map((p) => p.cptCode),
        },
        schedule,
        c.dateOfSurgery,
      ),
    ),
  }))

  const summary = computePayorMix(input)

  await logAudit({
    userId: user.id,
    action: "case_costing.payor_mix_viewed",
    entityType: "facility",
    entityId: facility.id,
    metadata: {
      caseCount: input.length,
      casesWithoutPayor: summary.casesWithoutPayor,
    },
  })

  return serialize(summary)
}
