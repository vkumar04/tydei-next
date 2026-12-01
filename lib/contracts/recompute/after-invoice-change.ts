import { prisma } from "@/lib/db"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsCoveringVendorsWhere } from "@/lib/contracts/contract-vendor-ids"

export async function recomputeAccrualsAfterInvoiceChange(
  facilityId: string,
  vendorIds: Iterable<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set([...vendorIds].filter((v): v is string => !!v))]
  if (ids.length === 0) return

  let contracts: { id: string }[] = []
  try {
    contracts = await prisma.contract.findMany({
      where: {
        facilityId,
        ...engineEligibleContractWhere(),
        AND: [contractsCoveringVendorsWhere(ids)],
        terms: { some: { termType: "payment_rebate", tiers: { some: {} } } },
      },
      select: { id: true },
    })
  } catch (err) {
    console.error("[recomputeAccrualsAfterInvoiceChange] contract lookup failed", err, { facilityId })
    return
  }

  const { recomputeAccrualForContractWithFacility } = await import(
    "@/lib/contracts/recompute/accrual-engine"
  )
  for (const contract of contracts) {
    try {
      await recomputeAccrualForContractWithFacility(contract.id, facilityId)
    } catch (err) {
      console.error("[recomputeAccrualsAfterInvoiceChange] accrual recompute failed", err, {
        facilityId,
        contractId: contract.id,
      })
    }
  }
}
