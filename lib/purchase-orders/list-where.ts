import type { POStatus, Prisma } from "@/lib/generated/prisma/client"

export type POContractScope = "on" | "off"

export interface POListFilter {
  vendorId?: string
  status?: POStatus
  contractScope?: POContractScope
}

export function purchaseOrderListWhere(
  facilityId: string,
  filters: POListFilter,
): Prisma.PurchaseOrderWhereInput {
  const conditions: Prisma.PurchaseOrderWhereInput[] = [{ facilityId }]
  if (filters.vendorId) conditions.push({ vendorId: filters.vendorId })
  conditions.push(
    filters.status ? { status: filters.status } : { status: { not: "cancelled" } },
  )
  if (filters.contractScope === "on") conditions.push({ isOffContract: false })
  if (filters.contractScope === "off") conditions.push({ isOffContract: true })
  return { AND: conditions }
}

export interface POTabCounts {
  all: number
  onContract: number
  offContract: number
  pending: number
}

export function poTabCounts(
  groups: readonly { status: POStatus; isOffContract: boolean; count: number }[],
): POTabCounts {
  const out: POTabCounts = { all: 0, onContract: 0, offContract: 0, pending: 0 }
  for (const g of groups) {
    if (g.status === "cancelled") continue
    out.all += g.count
    if (g.isOffContract) out.offContract += g.count
    else out.onContract += g.count
    if (g.status === "pending") out.pending += g.count
  }
  return out
}
