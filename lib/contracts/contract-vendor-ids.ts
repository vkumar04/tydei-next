import type { Prisma } from "@/lib/generated/prisma/client"

export function contractVendorIds(contract: {
  vendorId: string | null
  additionalVendorIds?: string[] | null
}): string[] {
  const ids = new Set<string>()
  if (contract.vendorId) ids.add(contract.vendorId)
  for (const v of contract.additionalVendorIds ?? []) {
    if (v) ids.add(v)
  }
  return Array.from(ids)
}

export function contractsCoveringVendorsWhere(
  vendorIds: Iterable<string>,
): Prisma.ContractWhereInput {
  const ids = [...new Set(vendorIds)].filter((v) => !!v)
  return {
    OR: [{ vendorId: { in: ids } }, { additionalVendorIds: { hasSome: ids } }],
  }
}
