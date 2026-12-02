export interface DiscrepancyRecord {
  direction: "overcharge" | "undercharge"
  amount: number
  vendorId: string
  vendorName: string
  vendorItemNo: string | null
  itemDescription: string | null
  facilityId: string
  facilityName: string
  disputeStatus?: "none" | "disputed" | "resolved" | "rejected" | null
}

export interface AggregatedGroup<TKey> {
  key: TKey
  label: string
  overchargeTotal: number
  underchargeTotal: number
  netTotal: number
  count: number
}

export interface DiscrepancyReport {
  overall: {
    overchargeTotal: number
    underchargeTotal: number
    recoveryPotential: number
    netTotal: number
    count: number
    disputeRollup: {
      none: number
      disputed: number
      resolved: number
      rejected: number
    }
  }
  topVendors: AggregatedGroup<string>[]
  topItems: AggregatedGroup<string>[]
  byFacility: AggregatedGroup<string>[]
}

function bucketByKey<TKey>(
  records: DiscrepancyRecord[],
  keyFn: (r: DiscrepancyRecord) => TKey | null,
  labelFn: (r: DiscrepancyRecord) => string,
): Map<TKey, AggregatedGroup<TKey>> {
  const map = new Map<TKey, AggregatedGroup<TKey>>()
  for (const r of records) {
    const key = keyFn(r)
    if (key === null) continue
    const existing = map.get(key) ?? {
      key,
      label: labelFn(r),
      overchargeTotal: 0,
      underchargeTotal: 0,
      netTotal: 0,
      count: 0,
    }
    if (r.direction === "overcharge") {
      existing.overchargeTotal += r.amount
    } else {
      existing.underchargeTotal += r.amount
    }
    existing.netTotal = existing.overchargeTotal - existing.underchargeTotal
    existing.count += 1
    map.set(key, existing)
  }
  return map
}

export function aggregateDiscrepancies(
  records: DiscrepancyRecord[],
  options?: {
    topVendors?: number
    topItems?: number
  },
): DiscrepancyReport {
  const topVendorCap = options?.topVendors ?? 20
  const topItemCap = options?.topItems ?? 50

  let overchargeTotal = 0
  let underchargeTotal = 0
  const disputeRollup = { none: 0, disputed: 0, resolved: 0, rejected: 0 }
  for (const r of records) {
    if (r.direction === "overcharge") overchargeTotal += r.amount
    else underchargeTotal += r.amount
    const ds = r.disputeStatus ?? "none"
    disputeRollup[ds] = (disputeRollup[ds] ?? 0) + 1
  }

  const vendorMap = bucketByKey<string>(
    records,
    (r) => r.vendorId,
    (r) => r.vendorName,
  )
  const itemMap = bucketByKey<string>(
    records,
    (r) => r.vendorItemNo,
    (r) => r.itemDescription ?? r.vendorItemNo ?? "(unknown)",
  )
  const facilityMap = bucketByKey<string>(
    records,
    (r) => r.facilityId,
    (r) => r.facilityName,
  )

  const sortByOvercharge = <TKey>(
    groups: AggregatedGroup<TKey>[],
  ): AggregatedGroup<TKey>[] =>
    [...groups].sort((a, b) => b.overchargeTotal - a.overchargeTotal)

  return {
    overall: {
      overchargeTotal,
      underchargeTotal,
      recoveryPotential: overchargeTotal,
      netTotal: overchargeTotal - underchargeTotal,
      count: records.length,
      disputeRollup,
    },
    topVendors: sortByOvercharge(Array.from(vendorMap.values())).slice(
      0,
      topVendorCap,
    ),
    topItems: sortByOvercharge(Array.from(itemMap.values())).slice(
      0,
      topItemCap,
    ),
    byFacility: sortByOvercharge(Array.from(facilityMap.values())),
  }
}
