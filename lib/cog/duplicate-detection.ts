export interface COGRecordForDedup {
  id?: string
  inventoryNumber: string
  vendorItemNo: string | null
  transactionDate: Date
  unitCost: number
  quantity: number
  extendedPrice?: number | null
  vendorName?: string | null
}

export type DuplicateMatchKey = "inventory_number" | "vendor_item_no" | "both"

export interface DuplicateGroup {
  groupKey: string
  matchKey: DuplicateMatchKey
  records: COGRecordForDedup[]
  isExactMatch: boolean
}

export interface DuplicateDetectionReport {
  groups: DuplicateGroup[]
  exactMatchCount: number
  partialMatchCount: number
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function fullKey(record: COGRecordForDedup): string {
  const ext =
    record.extendedPrice === null || record.extendedPrice === undefined
      ? "__null__"
      : String(record.extendedPrice)
  return [
    record.inventoryNumber,
    record.vendorItemNo ?? "__null__",
    dateKey(record.transactionDate),
    String(record.quantity),
    String(record.unitCost),
    ext,
  ].join("|")
}

function sortGroups(groups: DuplicateGroup[]): DuplicateGroup[] {
  return [...groups].sort((a, b) => {
    if (b.records.length !== a.records.length) {
      return b.records.length - a.records.length
    }
    return a.groupKey.localeCompare(b.groupKey)
  })
}

export function detectDuplicates(
  records: COGRecordForDedup[],
): DuplicateDetectionReport {
  if (records.length === 0) {
    return { groups: [], exactMatchCount: 0, partialMatchCount: 0 }
  }

  const buckets = new Map<string, COGRecordForDedup[]>()
  for (const record of records) {
    const key = fullKey(record)
    const bucket = buckets.get(key) ?? []
    bucket.push(record)
    buckets.set(key, bucket)
  }

  const groups: DuplicateGroup[] = []
  for (const [groupKey, bucket] of buckets) {
    if (bucket.length < 2) continue
    groups.push({
      groupKey,
      matchKey: "both",
      records: bucket,
      isExactMatch: true,
    })
  }

  const sorted = sortGroups(groups)
  const exactMatchCount = sorted.reduce((sum, g) => sum + g.records.length, 0)

  return {
    groups: sorted,
    exactMatchCount,
    partialMatchCount: 0,
  }
}
