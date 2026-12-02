"use server"

import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { loadContractRenewalRisk } from "@/lib/contracts/renewal-risk"
import { requireContractScope } from "@/lib/actions/analytics/_scope"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"

export async function getRenewalRisk(contractId: string) {
  return withTelemetry("getRenewalRisk", { contractId }, async () => {
    try {
      return await _getRenewalRiskImpl(contractId)
    } catch (err) {
      console.error("[getRenewalRisk]", err, { contractId })
      throw new Error("Renewal risk is unavailable for this contract.")
    }
  })
}

async function _getRenewalRiskImpl(contractId: string) {
  const scope = await requireContractScope(contractId)

  const contract = await prisma.contract.findFirstOrThrow({
    where: { id: contractId },
    include: {
      contractFacilities: { select: { facilityId: true } },
      productCategory: { select: { name: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
    },
  })

  const result = await loadContractRenewalRisk(contract, {
    callerFacilityId: scope.kind === "facility" ? scope.facilityId : null,
    asOf: new Date(),
    vendorScope:
      scope.kind === "vendor"
        ? { vendorId: scope.vendorId, divisionIds: scope.divisionIds }
        : undefined,
  })

  return serialize(result)
}
