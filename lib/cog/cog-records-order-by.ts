import type { Prisma } from "@/lib/generated/prisma/client"
import type { COGSortableColumn } from "@/lib/validators/cog-records"

export function cogRecordsOrderBy(
  sortBy: COGSortableColumn | undefined,
  sortOrder: Prisma.SortOrder | undefined,
): Prisma.COGRecordOrderByWithRelationInput[] {
  const direction = sortOrder ?? "desc"
  const primary: Prisma.COGRecordOrderByWithRelationInput = sortBy
    ? { [sortBy]: direction }
    : { transactionDate: "desc" }
  return [primary, { id: sortBy ? direction : "desc" }]
}
