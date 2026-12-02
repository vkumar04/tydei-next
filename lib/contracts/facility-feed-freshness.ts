import { prisma } from "@/lib/db"

export type FacilityFeedDates = ReadonlyMap<string, Date>

export async function loadFacilityFeedDates(
  facilityIds: readonly string[],
  asOf: Date,
  vendorIds?: readonly string[],
): Promise<FacilityFeedDates> {
  const ids = Array.from(new Set(facilityIds))
  const vendorScope = vendorIds === undefined ? {} : { vendorId: { in: Array.from(new Set(vendorIds)) } }
  const latest = await Promise.all(
    ids.map(async (facilityId) => {
      const row = await prisma.cOGRecord.findFirst({
        where: { facilityId, ...vendorScope, transactionDate: { lte: asOf } },
        orderBy: { transactionDate: "desc" },
        select: { transactionDate: true },
      })
      return [facilityId, row?.transactionDate ?? null] as const
    }),
  )
  const out = new Map<string, Date>()
  for (const [facilityId, date] of latest) {
    if (date) out.set(facilityId, date)
  }
  return out
}

export function latestFeedDateFor(
  feed: FacilityFeedDates,
  facilityIds: readonly string[],
): Date | null {
  let latest: Date | null = null
  for (const id of facilityIds) {
    const date = feed.get(id)
    if (date && (latest === null || date.getTime() > latest.getTime())) latest = date
  }
  return latest
}

export async function loadLatestFeedDate(
  facilityIds: readonly string[],
  asOf: Date,
  vendorIds?: readonly string[],
): Promise<Date | null> {
  return latestFeedDateFor(await loadFacilityFeedDates(facilityIds, asOf, vendorIds), facilityIds)
}
