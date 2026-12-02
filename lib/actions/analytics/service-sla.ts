"use server"

import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { serviceSlaPenalty } from "@/lib/contracts/sla-penalty"
import { requireContractScope } from "@/lib/actions/analytics/_scope"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"

export interface ServiceSlaInput {
  contractId: string
  actualResponseHours: number
  slaResponseHours: number
  hourlyPenaltyRate?: number
  actualUptimePct: number
  slaUptimePct: number
}

export async function evaluateServiceSla(input: ServiceSlaInput) {
  return withTelemetry(
    "evaluateServiceSla",
    { contractId: input.contractId },
    async () => {
      try {
        return await _evaluateServiceSlaImpl(input)
      } catch (err) {
        console.error("[evaluateServiceSla]", err, {
          contractId: input.contractId,
        })
        throw new Error("SLA evaluation is unavailable for this contract.")
      }
    },
  )
}

async function _evaluateServiceSlaImpl(input: ServiceSlaInput) {
  await requireContractScope(input.contractId)

  const contract = await prisma.contract.findFirstOrThrow({
    where: { id: input.contractId },
    select: { annualValue: true, contractType: true },
  })

  const result = serviceSlaPenalty({
    actualResponseHours: input.actualResponseHours,
    slaResponseHours: input.slaResponseHours,
    hourlyPenaltyRate: input.hourlyPenaltyRate ?? 250,
    actualUptimePct: input.actualUptimePct,
    slaUptimePct: input.slaUptimePct,
    annualFee: Number(contract.annualValue ?? 0),
  })

  return serialize({
    ...result,
    contractType: contract.contractType,
    annualFee: Number(contract.annualValue ?? 0),
  })
}
