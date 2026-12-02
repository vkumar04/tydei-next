"use client"

import { useEffect, useRef } from "react"
import type { Dispatch, SetStateAction } from "react"
import { toast } from "sonner"

import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { getVendorProposalDetail } from "@/lib/actions/prospective"
import type { VendorContractVariant } from "@/lib/prospective-analysis/vendor-prospective-analyzer"
import { NO_PROPOSAL, makeConstruct, type ConstructForm } from "./construct-form"

export interface ProposalHydrationSetters {
  setFacilityId: Dispatch<SetStateAction<string>>
  setProposalCategories: Dispatch<SetStateAction<string[]>>
  setCategorySpends: Dispatch<
    SetStateAction<{ _uid: string; category: string; spend: string }[]>
  >
  setUsageVolumeBySku: Dispatch<SetStateAction<Map<string, number>>>
  setUsageLoadedCount: Dispatch<SetStateAction<number>>
  setCurrentPriceBySku: Dispatch<SetStateAction<Map<string, number>>>
  setPriceLoadedCount: Dispatch<SetStateAction<number>>
  setTargetMargin: Dispatch<SetStateAction<string>>
  setFloorMargin: Dispatch<SetStateAction<string>>
  setCurrentShare: Dispatch<SetStateAction<string>>
  setInternalUnitCost: Dispatch<SetStateAction<string>>
  setContractVariant: Dispatch<SetStateAction<VendorContractVariant>>
  setEquipmentCost: Dispatch<SetStateAction<string>>
  setMaintenanceCost: Dispatch<SetStateAction<string>>
  setTermMonths: Dispatch<SetStateAction<string>>
  setInterestRate: Dispatch<SetStateAction<string>>
  setDiscountRate: Dispatch<SetStateAction<string>>
  setTargetShare: Dispatch<SetStateAction<string>>
  setConstructs: Dispatch<SetStateAction<ConstructForm[]>>
}

export function useProposalHydration(
  proposalRowId: string,
  setters: ProposalHydrationSetters,
) {
  const {
    setFacilityId,
    setProposalCategories,
    setCategorySpends,
    setUsageVolumeBySku,
    setUsageLoadedCount,
    setCurrentPriceBySku,
    setPriceLoadedCount,
    setTargetMargin,
    setFloorMargin,
    setCurrentShare,
    setInternalUnitCost,
    setContractVariant,
    setEquipmentCost,
    setMaintenanceCost,
    setTermMonths,
    setInterestRate,
    setDiscountRate,
    setTargetShare,
    setConstructs,
  } = setters
  const appliedProposalRef = useRef<string | null>(null)
  useEffect(() => {
    if (proposalRowId === NO_PROPOSAL || appliedProposalRef.current === proposalRowId) return
    appliedProposalRef.current = proposalRowId
    void getVendorProposalDetail(proposalRowId)
      .then((detail) => {
        if (detail.facilities.length === 1 && detail.facilities[0]) {
          setFacilityId(detail.facilities[0].id)
        }
        const cats = (detail.productCategories ?? []).filter(Boolean)
        setProposalCategories(cats)
        if (cats[0]) {
          setCategorySpends((prev) =>
            prev.length === 1 && !prev[0]!.category
              ? [{ ...prev[0]!, category: cats[0]! }]
              : prev,
          )
        }
        const items = detail.pricingItems ?? []
        const volMap = new Map<string, number>()
        const priceMap = new Map<string, number>()
        for (const it of items) {
          const sku = normalizeSku(it.vendorItemNo)
          if (!sku) continue
          if (it.quantity != null && it.quantity > 0) volMap.set(sku, it.quantity)
          if (it.currentPrice != null && it.currentPrice > 0) priceMap.set(sku, it.currentPrice)
        }
        if (volMap.size > 0) {
          setUsageVolumeBySku(volMap)
          setUsageLoadedCount(volMap.size)
        }
        if (priceMap.size > 0) {
          setCurrentPriceBySku(priceMap)
          setPriceLoadedCount(priceMap.size)
        }
        const fillAtPristine = (
          set: Dispatch<SetStateAction<string>>,
          pristine: string,
          value: number | string | null | undefined,
        ) => {
          if (value == null || value === "") return
          set((prev) => (prev === pristine ? String(value) : prev))
        }
        const a = detail.dealAssumptions
        if (a) {
          fillAtPristine(setTargetMargin, "40", a.targetMarginPct)
          fillAtPristine(setFloorMargin, "25", a.floorMarginPct)
          fillAtPristine(setCurrentShare, "", a.currentSharePct)
          setCategorySpends((prev) => {
            const pristine =
              prev.length === 1 && !prev[0]!.category && !prev[0]!.spend
            if (!pristine) return prev
            const saved = a.estimatedCategorySpends?.length
              ? a.estimatedCategorySpends
              : a.estimatedSpend != null || a.estimatedSpendCategory
                ? [
                    {
                      category: a.estimatedSpendCategory ?? "",
                      spend: a.estimatedSpend,
                    },
                  ]
                : null
            return saved
              ? saved.map((r) => ({
                  _uid: crypto.randomUUID(),
                  category: r.category ?? "",
                  spend: r.spend != null ? String(r.spend) : "",
                }))
              : prev
          })
          fillAtPristine(setInternalUnitCost, "", a.internalUnitCost)
          setContractVariant(a.contractVariant)
          if (a.capital) {
            fillAtPristine(setEquipmentCost, "", a.capital.equipmentCost)
            if (a.capital.annualMaintenanceCost > 0) {
              fillAtPristine(
                setMaintenanceCost,
                "",
                a.capital.annualMaintenanceCost,
              )
            }
            fillAtPristine(setTermMonths, "60", a.capital.termMonths)
            fillAtPristine(setInterestRate, "5", a.capital.interestRatePct)
            fillAtPristine(setDiscountRate, "10", a.capital.discountRatePct)
          }
        }
        fillAtPristine(setTargetShare, "", detail.dealHandoff?.targetSharePct)
        const costed = items.filter(
          (it) => it.costBasis != null && it.costBasis > 0,
        )
        if (costed.length > 0) {
          const totalQty = costed.reduce((s, it) => s + (it.quantity ?? 1), 0)
          const weighted =
            costed.reduce(
              (s, it) => s + it.costBasis! * (it.quantity ?? 1),
              0,
            ) / Math.max(1, totalQty)
          setInternalUnitCost((prev) =>
            prev ? prev : String(Math.round(weighted * 100) / 100),
          )
        }
        const saved = detail.dealConstructs ?? []
        if (saved.length > 0) {
          setConstructs(
            saved.map((c) =>
              makeConstruct({
                benchmarkId: c.benchmarkId,
                productName: c.productName || "(unnamed)",
                category: c.category ?? "",
                current: c.current ? String(c.current) : "",
                floor: c.floor ? String(c.floor) : "",
                target: c.target ? String(c.target) : "",
                ask: c.ask ? String(c.ask) : "",
                annualVolume: c.annualVolume ? String(c.annualVolume) : "",
                rebatePercent: c.rebatePercent ? String(c.rebatePercent) : "0",
              }),
            ),
          )
        }
        const refCount = Math.max(volMap.size, priceMap.size)
        if (saved.length > 0) {
          toast.success("Loaded your saved deal + usage/pricing from the proposal")
        } else if (refCount > 0) {
          toast.success(
            `Loaded usage + pricing for ${refCount} item${refCount === 1 ? "" : "s"} — add products from the benchmark list`,
          )
        }
      })
      .catch(() => {
      })
  }, [
    proposalRowId,
    setFacilityId,
    setProposalCategories,
    setCategorySpends,
    setUsageVolumeBySku,
    setUsageLoadedCount,
    setCurrentPriceBySku,
    setPriceLoadedCount,
    setTargetMargin,
    setFloorMargin,
    setCurrentShare,
    setInternalUnitCost,
    setContractVariant,
    setEquipmentCost,
    setMaintenanceCost,
    setTermMonths,
    setInterestRate,
    setDiscountRate,
    setTargetShare,
    setConstructs,
  ])
}
