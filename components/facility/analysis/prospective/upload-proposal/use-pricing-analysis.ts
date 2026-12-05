import { clientErrorMessage } from "@/lib/action-result"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { VendorOption } from "../types"
import type { useAnalyzeProspectiveProposal } from "../hooks"
import {
  getCogPricingBenchmarks,
} from "@/lib/actions/prospective"
import type {
  AnalyzeProposalInput,
  VendorLookbackComparison,
} from "@/lib/actions/prospective-analysis"
import { resolveAnalysisVendorId } from "@/lib/prospective-analysis/analysis-vendor"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import {
  readPricingRows,
  pricingRowsToItems,
} from "../pricing-file-reader"
import type { PricingFileDropzoneHandle } from "@/components/shared/uploads/pricing-file-dropzone"
import type { ResolvedMapping } from "@/components/shared/uploads/field-spec"
import {
  analyzePricingFile,
  type PricingFileAnalysis,
  type PricingFileItem,
} from "@/lib/prospective-analysis/pricing-file-analysis"
import { pricingSignalFrom } from "./verdict-signals"
import { priceVsMarketFromAnalysis } from "./scoring-helpers"
import type { AnalysisSessionRefs } from "./analysis-session"

export function usePricingAnalysis({
  session,
  vendors,
  lookback,
  analysisVendorId,
  analyzeMutation,
}: {
  session: AnalysisSessionRefs
  vendors: VendorOption[]
  lookback: VendorLookbackComparison | null
  analysisVendorId: string | null
  analyzeMutation: ReturnType<typeof useAnalyzeProspectiveProposal>
}) {
  const {
    resetGenRef,
    selectedVendorIdRef,
    pricingAnalysisRef,
    lastScoredRef,
    onProposalScoredRef,
    lastPricingJoinVendorRef,
  } = session

  const [pricingAnalysis, setPricingAnalysis] =
    useState<PricingFileAnalysis | null>(null)
  const [pricingFileName, setPricingFileName] = useState<string | null>(null)
  const [pricingAnalyzing, setPricingAnalyzing] = useState(false)
  const [pricingPhase, setPricingPhase] = useState<
    "reading" | "matching" | null
  >(null)
  const [pricingMatchCount, setPricingMatchCount] = useState<number>(0)
  const [pricingVendorMismatch, setPricingVendorMismatch] = useState<{
    vendorName: string
    matchesOtherVendor: boolean
  } | null>(null)
  const [pricingFileItems, setPricingFileItems] = useState<{
    items: PricingFileItem[]
    fileName: string
  } | null>(null)

  const joinAndAnalyzePricing = useCallback(
    async (items: PricingFileItem[], fileName: string, gen: number) => {
      if (resetGenRef.current === gen) {
        setPricingMatchCount(items.length)
        setPricingPhase("matching")
      }
      const vendorIdForJoin = resolveAnalysisVendorId(
        selectedVendorIdRef.current,
        lookback?.vendorId ?? null,
      )
      lastPricingJoinVendorRef.current = vendorIdForJoin
      const benchmarks = await getCogPricingBenchmarks({
        itemNumbers: items.map((i) => i.itemNumber),
        vendorId: vendorIdForJoin,
      }).catch((err) => {
        console.error("[proposal-analyzer] COG benchmark join failed:", err)
        toast.warning(
          "Couldn't load COG benchmarks — variance will only use the file's own current-price column.",
        )
        return []
      })
      const bySku = new Map(benchmarks.map((b) => [b.skuKey, b]))
      const joined: PricingFileItem[] = items.map((i) => {
        const b = bySku.get(normalizeSku(i.itemNumber))
        if (!b) return i
        return {
          ...i,
          currentPrice: b.currentPrice,
          estimatedAnnualQty: i.estimatedAnnualQty ?? b.annualQty,
        }
      })
      const result = analyzePricingFile(joined)

      let mismatch: { vendorName: string; matchesOtherVendor: boolean } | null =
        null
      if (
        vendorIdForJoin &&
        result.summary.totalItems > 0 &&
        result.summary.itemsWithCOGMatch === 0
      ) {
        const selected = vendors.find((v) => v.id === vendorIdForJoin)
        const vendorLabel =
          selected?.displayName ??
          selected?.name ??
          lookback?.vendorName ??
          "the selected vendor"
        const unscoped = await getCogPricingBenchmarks({
          itemNumbers: items.map((i) => i.itemNumber),
          vendorId: null,
        }).catch(() => [])
        mismatch = {
          vendorName: vendorLabel,
          matchesOtherVendor: unscoped.length > 0,
        }
      }

      if (resetGenRef.current !== gen) return
      setPricingVendorMismatch(mismatch)
      setPricingAnalysis(result)
      pricingAnalysisRef.current = result
      setPricingFileName(fileName)
      setPricingFileItems({ items, fileName })
      toast.success(
        `Price file analyzed — ${result.summary.itemsWithCOGMatch} of ${result.summary.totalItems} lines matched to COG`,
      )

      const scored = lastScoredRef.current
      const priceVsMarket = priceVsMarketFromAnalysis(result)
      if (scored?.source === "upload" && scored.input) {
        try {
          const rescoreInput: AnalyzeProposalInput = {
            ...scored.input,
            priceVsMarket,
          }
          const rescored = await analyzeMutation.mutateAsync(rescoreInput)
          if (resetGenRef.current !== gen) return
          onProposalScoredRef.current({
            ...scored,
            input: rescoreInput,
            result: rescored,
            signals: {
              lookback: scored.signals?.lookback ?? null,
              legal: scored.signals?.legal ?? null,
              pricing: pricingSignalFrom(result),
            },
          })
          toast.success(
            priceVsMarket >= 0
              ? `Deal score updated — proposal is ${priceVsMarket}% cheaper than current price`
              : `Deal score updated — proposal is ${Math.abs(priceVsMarket)}% above current price`,
          )
        } catch (err) {
          console.error(
            "[proposal-analyzer] price-vs-market re-score failed:",
            err,
          )
        }
      }
    },
    [
      lookback?.vendorId,
      lookback?.vendorName,
      vendors,
      analyzeMutation,
      resetGenRef,
      selectedVendorIdRef,
      pricingAnalysisRef,
      lastScoredRef,
      onProposalScoredRef,
      lastPricingJoinVendorRef,
    ],
  )

  const mappingFallbackRef = useRef<PricingFileDropzoneHandle>(null)

  const handlePricingFile = useCallback(
    async (file: File) => {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? ""
      if (!["csv", "xls", "xlsx"].includes(ext)) {
        toast.error("Price file must be CSV or Excel.")
        return
      }
      const gen = resetGenRef.current
      setPricingAnalyzing(true)
      setPricingPhase("reading")
      try {
        const { headers, rows } = await readPricingRows(file)
        const items = pricingRowsToItems(headers, rows)
        if (items.length === 0) {
          mappingFallbackRef.current?.openWithFile(file)
          return
        }
        await joinAndAnalyzePricing(items, file.name, gen)
      } catch (err) {
        if (resetGenRef.current !== gen) return
        toast.error(clientErrorMessage(err, "Price file parse failed"))
      } finally {
        setPricingAnalyzing(false)
        setPricingPhase(null)
      }
    },
    [joinAndAnalyzePricing, resetGenRef],
  )

  const handleMappedPricingImport = useCallback(
    async (
      rows: Record<string, string>[],
      mapping: ResolvedMapping,
      meta: { fileName: string; headers: string[] },
    ) => {
      const items = pricingRowsToItems(meta.headers, rows, mapping)
      if (items.length === 0) {
        throw new Error(
          "no items found with this mapping — the mapped item-number column has no values.",
        )
      }
      const gen = resetGenRef.current
      setPricingAnalyzing(true)
      try {
        await joinAndAnalyzePricing(items, meta.fileName, gen)
      } finally {
        if (resetGenRef.current === gen) {
          setPricingAnalyzing(false)
          setPricingPhase(null)
        }
      }
    },
    [joinAndAnalyzePricing, resetGenRef],
  )

  useEffect(() => {
    if (!pricingFileItems || pricingAnalyzing) return
    if (lastPricingJoinVendorRef.current === analysisVendorId) return
    const gen = resetGenRef.current
    setPricingAnalyzing(true)
    joinAndAnalyzePricing(pricingFileItems.items, pricingFileItems.fileName, gen)
      .catch((err) => {
        if (resetGenRef.current !== gen) return
        toast.error(
          clientErrorMessage(err, "Price re-analysis failed"),
        )
      })
      .finally(() => {
        if (resetGenRef.current === gen) {
          setPricingAnalyzing(false)
          setPricingPhase(null)
        }
      })
  }, [
    analysisVendorId,
    pricingFileItems,
    pricingAnalyzing,
    joinAndAnalyzePricing,
    lastPricingJoinVendorRef,
    resetGenRef,
  ])

  const resetPricingAnalysis = useCallback(() => {
    setPricingAnalysis(null)
    setPricingFileName(null)
    setPricingAnalyzing(false)
    setPricingPhase(null)
    setPricingVendorMismatch(null)
    setPricingFileItems(null)
    lastPricingJoinVendorRef.current = null
    pricingAnalysisRef.current = null
  }, [lastPricingJoinVendorRef, pricingAnalysisRef])

  return {
    pricingAnalysis,
    pricingFileName,
    pricingAnalyzing,
    pricingPhase,
    pricingMatchCount,
    pricingVendorMismatch,
    mappingFallbackRef,
    handlePricingFile,
    handleMappedPricingImport,
    resetPricingAnalysis,
  }
}
