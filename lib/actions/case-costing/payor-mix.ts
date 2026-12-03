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
import { loadPayorContractIdentities } from "@/lib/case-costing/payor-rate-schedule"

export async function getFacilityPayorMix(): Promise<PayorMixSummary> {
  const { facility, user } = await requireFacility()

  const [cases, facilityContracts] = await Promise.all([
    prisma.case.findMany({
      where: { facilityId: facility.id },
      select: {
        payorClass: true,
        payorContractId: true,
        totalReimbursement: true,
      },
    }),
    loadPayorContractIdentities(facility.id),
  ])

  const input: CaseWithPayor[] = cases.map((c) => ({
    payorType: casePayorMixClass(facilityContracts, {
      payorClass: c.payorClass,
      payorContractId: c.payorContractId,
    }),
    totalReimbursement: Number(c.totalReimbursement),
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
