import type { Prisma, COGMatchStatus } from "@/lib/generated/prisma/client"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

export const COG_VARIANCE_ONLY = "variance_only" as const

const VARIANCE_ONLY_STATUSES: readonly COGMatchStatus[] = [
  "off_contract_item",
  "price_variance",
] as const

export const COG_MATCH_STATUS_VALUES: readonly COGMatchStatus[] = [
  "pending",
  "on_contract",
  "off_contract_item",
  "out_of_scope",
  "unknown_vendor",
  "price_variance",
] as const

export interface CogRecordFilterInput {
  search?: string | null
  vendorId?: string | null
  matchStatus?: string | null
  dateFrom?: string | Date | null
  dateTo?: string | Date | null
}

function toDate(raw: string | Date | null | undefined): Date | undefined {
  if (!raw) return undefined
  const d = raw instanceof Date ? raw : new Date(raw)
  return Number.isNaN(d.getTime()) ? undefined : d
}

export function cogRecordWhere(
  facilityId: string,
  filters: CogRecordFilterInput = {},
): Prisma.COGRecordWhereInput {
  const conditions: Prisma.COGRecordWhereInput[] = [{ facilityId }]

  const search = filters.search?.trim()
  if (search) {
    conditions.push({
      OR: [
        { inventoryDescription: insensitiveContains(search) },
        { inventoryNumber: insensitiveContains(search) },
        { vendorItemNo: insensitiveContains(search) },
      ],
    })
  }

  if (filters.vendorId) conditions.push({ vendorId: filters.vendorId })

  if (filters.matchStatus) {
    if (filters.matchStatus === COG_VARIANCE_ONLY) {
      conditions.push({ matchStatus: { in: [...VARIANCE_ONLY_STATUSES] } })
    } else if (
      COG_MATCH_STATUS_VALUES.includes(filters.matchStatus as COGMatchStatus)
    ) {
      conditions.push({ matchStatus: filters.matchStatus as COGMatchStatus })
    }
  }

  const gte = toDate(filters.dateFrom)
  const lte = toDate(filters.dateTo)
  if (gte) conditions.push({ transactionDate: { gte } })
  if (lte) conditions.push({ transactionDate: { lte } })

  return { AND: conditions }
}

export function hasCogFilters(filters: CogRecordFilterInput = {}): boolean {
  return Boolean(
    filters.search?.trim() ||
      filters.vendorId ||
      filters.matchStatus ||
      filters.dateFrom ||
      filters.dateTo,
  )
}
