"use client"

import { useEffect, useRef, useState } from "react"
import type { Dispatch, SetStateAction } from "react"

import { getFacilityActualsForVendor } from "@/lib/actions/vendor-prospective"

export interface FacilityActualsSyncTargets {
  setCurrentPriceBySku: Dispatch<SetStateAction<Map<string, number>>>
  setPriceLoadedCount: Dispatch<SetStateAction<number>>
  setUsageVolumeBySku: Dispatch<SetStateAction<Map<string, number>>>
  setUsageLoadedCount: Dispatch<SetStateAction<number>>
  backfillFromReference: (ref: {
    volume?: Map<string, number>
    price?: Map<string, number>
  }) => void
  setCurrentShare: Dispatch<SetStateAction<string>>
  setUncategorizedSpend: Dispatch<SetStateAction<number>>
  setCategorySpends: Dispatch<
    SetStateAction<{ _uid: string; category: string; spend: string }[]>
  >
}

export function useFacilityActualsSync(
  facilityId: string,
  benchmarks: { itemNumber: string }[] | undefined,
  targets: FacilityActualsSyncTargets,
): "two_way" | "one_way" | null {
  const {
    setCurrentPriceBySku,
    setPriceLoadedCount,
    setUsageVolumeBySku,
    setUsageLoadedCount,
    backfillFromReference,
    setCurrentShare,
    setUncategorizedSpend,
    setCategorySpends,
  } = targets
  const appliedFacilityActualsRef = useRef<string | null>(null)
  const [actualsSyncMode, setActualsSyncMode] = useState<
    "two_way" | "one_way" | null
  >(null)
  useEffect(() => {
    if (!facilityId || benchmarks === undefined) return
    if (appliedFacilityActualsRef.current === facilityId) return
    appliedFacilityActualsRef.current = facilityId
    setActualsSyncMode(null)
    setUncategorizedSpend(0)
    void getFacilityActualsForVendor(
      facilityId,
      benchmarks.map((b) => b.itemNumber),
    )
      .then((res) => {
        setActualsSyncMode(res.mode)
        if (res.mode !== "two_way") return
        const priceMap = new Map<string, number>()
        const volMap = new Map<string, number>()
        for (const it of res.items) {
          if (it.avgUnitPrice > 0) priceMap.set(it.sku, it.avgUnitPrice)
          if (it.annualQty > 0) volMap.set(it.sku, it.annualQty)
        }
        if (priceMap.size > 0) {
          setCurrentPriceBySku((prev) => (prev.size > 0 ? prev : priceMap))
          setPriceLoadedCount((prev) => (prev > 0 ? prev : priceMap.size))
        }
        if (volMap.size > 0) {
          setUsageVolumeBySku((prev) => (prev.size > 0 ? prev : volMap))
          setUsageLoadedCount((prev) => (prev > 0 ? prev : volMap.size))
        }
        backfillFromReference({ volume: volMap, price: priceMap })
        const share = res.currentSharePct
        if (share != null) {
          setCurrentShare((prev) => (prev ? prev : String(share)))
        }
        setUncategorizedSpend(res.uncategorizedSpend)
        const spend = res.categorySpend
        if (spend != null && spend > 0) {
          setCategorySpends((prev) =>
            prev.length === 1 && !prev[0]!.spend
              ? [{ ...prev[0]!, spend: String(Math.round(spend)) }]
              : prev,
          )
        }
      })
      .catch(() => {
      })
  }, [
    facilityId,
    benchmarks,
    setCurrentPriceBySku,
    setPriceLoadedCount,
    setUsageVolumeBySku,
    setUsageLoadedCount,
    backfillFromReference,
    setCurrentShare,
    setUncategorizedSpend,
    setCategorySpends,
  ])
  return actualsSyncMode
}
