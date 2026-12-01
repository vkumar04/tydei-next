import { prisma } from "@/lib/db"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import type { Prisma } from "@/lib/generated/prisma/client"

export async function recomputeAccrualsAfterCogChange(
  facilityId: string,
  vendorIds: Iterable<string | null | undefined>,
  options: {
    includeContractIds?: readonly string[]
    excludeContractIds?: readonly string[]
    refreshMetrics?: boolean
  } = {},
): Promise<void> {
  const ids = [...new Set([...vendorIds].filter((v): v is string => !!v))]
  const includeIds = [...new Set(options.includeContractIds ?? [])]
  const excludeIds = new Set(options.excludeContractIds ?? [])
  if (ids.length === 0 && includeIds.length === 0) return

  if (options.refreshMetrics !== false && ids.length > 0) {
    try {
      const { refreshContractMetricsForVendor } = await import(
        "@/lib/contracts/refresh-metrics-for-vendor"
      )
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
    } catch (err) {
      console.error("[recomputeAccrualsAfterCogChange] refresh-metrics load failed", err, {
        facilityId,
      })
    }
  }

  const vendorWhere: Prisma.ContractWhereInput = {
    facilityId,
    ...engineEligibleContractWhere(),
    OR: [{ vendorId: { in: ids } }, { additionalVendorIds: { hasSome: ids } }],
  }
  const where: Prisma.ContractWhereInput =
    includeIds.length === 0
      ? vendorWhere
      : {
          OR: [
            ...(ids.length > 0 ? [vendorWhere] : []),
            { id: { in: includeIds }, ...contractsOwnedByFacility(facilityId) },
          ],
        }

  let contracts: { id: string; contractType: string }[] = []
  try {
    contracts = (
      await prisma.contract.findMany({
        where,
        select: { id: true, contractType: true },
      })
    ).filter((c) => !excludeIds.has(c.id))
  } catch (err) {
    console.error("[recomputeAccrualsAfterCogChange] contract lookup failed", err, {
      facilityId,
    })
  }
  if (contracts.length === 0) return

  const { recomputeAccrualForContractWithFacility } = await import(
    "@/lib/contracts/recompute/accrual-engine"
  )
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
  try {
    const { recomputeShortfallLedgersForContracts } = await import(
      "@/lib/contracts/refresh-metrics-for-vendor"
    )
    await recomputeShortfallLedgersForContracts(contracts, facilityId)
  } catch (err) {
    console.error("[recomputeAccrualsAfterCogChange] shortfall ledger failed", err, {
      facilityId,
    })
  }
}
