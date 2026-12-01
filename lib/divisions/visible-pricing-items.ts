import { prisma } from "@/lib/db"
import {
  contractsOwnedByVendor,
  vendorOwnershipWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

export async function filterPricingItemsToVisibleContracts<T extends { vendorItemNo: string }>(
  rows: T[],
  vendorId: string,
  divisionIds: string[] | undefined,
): Promise<T[]> {
  if (divisionIds === undefined || rows.length === 0) return rows
  const skus = Array.from(new Set(rows.map((r) => r.vendorItemNo.trim()).filter(Boolean)))
  if (skus.length === 0) return rows

  const priced = await prisma.contractPricing.findMany({
    where: {
      contract: vendorOwnershipWhere(vendorId),
      OR: skus.map((sku) => ({ vendorItemNo: { equals: sku, mode: "insensitive" as const } })),
    },
    select: { vendorItemNo: true, contractId: true },
  })
  if (priced.length === 0) return rows

  const contractIds = Array.from(new Set(priced.map((p) => p.contractId)))
  const visible = await prisma.contract.findMany({
    where: { AND: [{ id: { in: contractIds } }, contractsOwnedByVendor(vendorId, divisionIds)] },
    select: { id: true },
  })
  const visibleIds = new Set(visible.map((c) => c.id))

  const visibleSkus = new Set<string>()
  const pricedSkus = new Set<string>()
  for (const p of priced) {
    const key = normalizeSku(p.vendorItemNo)
    pricedSkus.add(key)
    if (visibleIds.has(p.contractId)) visibleSkus.add(key)
  }

  return rows.filter((r) => {
    const key = normalizeSku(r.vendorItemNo)
    return !pricedSkus.has(key) || visibleSkus.has(key)
  })
}
