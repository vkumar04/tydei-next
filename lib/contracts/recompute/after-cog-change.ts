import { prisma } from "@/lib/db"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

export async function recomputeAccrualsAfterCogChange(
  facilityId: string,
  vendorIds: Iterable<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set([...vendorIds].filter((v): v is string => !!v))]
  if (ids.length === 0) return

  const {
    refreshContractMetricsForVendor,
    recomputeShortfallLedgersForContracts,
  } = await import("@/lib/contracts/refresh-metrics-for-vendor")
  for (const vendorId of ids) {
    try {
      await refreshContractMetricsForVendor({
        vendorId,
        facilityId,
        shortfallLedger: false,
      })
    } catch (err) {
      console.error("[recomputeAccrualsAfterCogChange] refresh-metrics failed", err, {
        facilityId,
        vendorId,
      })
    }
  }

  const { recomputeAccrualForContractWithFacility } = await import(
    "@/lib/contracts/recompute/accrual-engine"
  )
  let contracts: { id: string; contractType: string }[] = []
  try {
    contracts = await prisma.contract.findMany({
      where: {
        facilityId,
        ...engineEligibleContractWhere(),
        OR: [{ vendorId: { in: ids } }, { additionalVendorIds: { hasSome: ids } }],
      },
      select: { id: true, contractType: true },
    })
  } catch (err) {
    console.error("[recomputeAccrualsAfterCogChange] contract lookup failed", err, {
      facilityId,
    })
  }
  for (const contract of contracts) {
    try {
      await recomputeAccrualForContractWithFacility(contract.id, facilityId)
    } catch (err) {
      console.error("[recomputeAccrualsAfterCogChange] accrual recompute failed", err, {
        facilityId,
        contractId: contract.id,
      })
    }
  }
  await recomputeShortfallLedgersForContracts(contracts, facilityId)
}
