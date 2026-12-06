import { clientErrorMessage } from "@/lib/action-result"
import { useCallback, useEffect, useState } from "react"
import {
  normalizeAIRebateValueChecked,
  subOnePercentRebateMessage,
} from "@/lib/contracts/rebate-value-normalize"
import { toast } from "sonner"
import { findPartialExtractionMessage } from "@/lib/ai/partial-extraction-warning"
import type {
  AnalysisPhase,
  ClauseAnalysis,
  ScoredProposal,
  VendorOption,
} from "../types"
import type {
  useAnalyzePDFClauses,
  useAnalyzeProspectiveProposal,
  useExtractAndAnalyzeCanonical,
} from "../hooks"
import {
  getVendorLookbackComparison,
  type LookbackExtractedTier,
  type VendorLookbackComparison,
} from "@/lib/actions/prospective-analysis"
import { matchVendorOptionByName } from "@/lib/prospective-analysis/analysis-vendor"
import type {
  ContractVariant,
  PDFContractAnalysisResult,
  UserSide,
} from "@/lib/contracts/clause-risk-analyzer"
import {
  buildScoringInput,
  deriveContractVariant,
  isSpendDollarTerm,
  priceVsMarketFromAnalysis,
  type ExtractedContract,
} from "./scoring-helpers"
import {
  legalSignalFrom,
  lookbackSignalFrom,
  pricingSignalFrom,
} from "./verdict-signals"
import type { AnalysisSessionRefs } from "./analysis-session"

export function useProposalPdfAnalysis({
  session,
  vendors,
  selectedVendorId,
  onVendorChange,
  onProposalScored,
  lastScored,
  onPhaseChange,
  analyzeMutation,
  clauseMutation,
  canonicalMutation,
}: {
  session: AnalysisSessionRefs
  vendors: VendorOption[]
  selectedVendorId: string | null
  onVendorChange: (vendorId: string | null) => void
  onProposalScored: (proposal: ScoredProposal) => void
  lastScored: ScoredProposal | null
  onPhaseChange: (phase: AnalysisPhase) => void
  analyzeMutation: ReturnType<typeof useAnalyzeProspectiveProposal>
  clauseMutation: ReturnType<typeof useAnalyzePDFClauses>
  canonicalMutation: ReturnType<typeof useExtractAndAnalyzeCanonical>
}) {
  const {
    resetGenRef,
    selectedVendorIdRef,
    lookbackRequestedVendorRef,
    pricingAnalysisRef,
  } = session

  const [isDragging, setIsDragging] = useState(false)
  const [clauseAnalysis, setClauseAnalysis] = useState<ClauseAnalysis | null>(
    lastScored?.clauseAnalysis ?? null,
  )
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null)
  const [clauseText, setClauseText] = useState("")
  const [side, setSide] = useState<UserSide>("FACILITY")
  const [variantOverride, setVariantOverride] = useState<
    ContractVariant | "auto"
  >("auto")
  const [canonicalResult, setCanonicalResult] = useState<{
    analysis: PDFContractAnalysisResult
    extractedClauseCount: number
    truncated: boolean
  } | null>(null)
  const [lookback, setLookback] = useState<VendorLookbackComparison | null>(
    null,
  )
  const [lookbackLoading, setLookbackLoading] = useState(false)
  const [detectedVendorName, setDetectedVendorName] = useState<string | null>(
    null,
  )
  const [extractedSpendTiers, setExtractedSpendTiers] = useState<
    LookbackExtractedTier[] | null
  >(null)

  const handleAnalyzeClauses = useCallback(async () => {
    const trimmed = clauseText.trim()
    if (!trimmed) {
      toast.error("Paste contract text first.")
      return
    }
    const gen = resetGenRef.current
    const variant =
      variantOverride === "auto" ? "USAGE_SPEND" : variantOverride
    const legacy = clauseMutation
      .mutateAsync({
        pdfText: trimmed,
        fileName: uploadedFileName ?? undefined,
      })
      .then((result) => {
        if (resetGenRef.current === gen) setClauseAnalysis(result)
      })
      .catch(() => {
      })

    const canonical = canonicalMutation
      .mutateAsync({
        pdfText: trimmed,
        side,
        contractVariant: variant,
        contractName: uploadedFileName ?? "Pasted contract text",
      })
      .then((result) => {
        if (resetGenRef.current === gen) setCanonicalResult(result)
      })
      .catch(() => {
      })

    await Promise.all([legacy, canonical])
    if (resetGenRef.current === gen) toast.success("Clause analysis complete")
  }, [
    canonicalMutation,
    clauseMutation,
    clauseText,
    variantOverride,
    side,
    uploadedFileName,
    resetGenRef,
  ])

  const handleFile = useCallback(
    async (file: File) => {
      const ext = file.name.split(".").pop()?.toLowerCase()
      if (ext !== "pdf") {
        toast.error("Drop the contract PDF here (price files go in the right dropzone).")
        return
      }

      const gen = resetGenRef.current
      onPhaseChange("analyzing")
      setUploadedFileName(file.name)
      setCanonicalResult(null)

      try {
        const formData = new FormData()
        formData.append("file", file)
        formData.append(
          "userInstructions",
          "Extract pricing, rebate tiers, term dates, and total contract value.",
        )
        const res = await fetch("/api/ai/extract-contract", {
          method: "POST",
          body: formData,
        })
        if (!res.ok) {
          const body = (await res
            .json()
            .catch(() => null)) as { error?: string } | null
          throw new Error(body?.error ?? "PDF extraction failed")
        }
        const json = (await res.json()) as {
          extracted: ExtractedContract
          pdfText?: string
          reviewWarnings?: unknown
        }
        const extracted = json.extracted
        const partial = findPartialExtractionMessage(json.reviewWarnings)
        if (partial) toast.warning(partial, { duration: 20_000 })

        const extractedTiers: LookbackExtractedTier[] = (extracted.terms ?? [])
          .filter((t) => isSpendDollarTerm(t.termType))
          .flatMap((t) =>
            (t.tiers ?? []).map((tier) => ({
              tierNumber: tier.tierNumber,
              spendMin: tier.spendMin ?? 0,
              rebateValue: tier.rebateValue ?? 0,
            })),
          )
        const subOnePercentNotes = (extracted.terms ?? [])
          .filter((t) => isSpendDollarTerm(t.termType))
          .flatMap((t) =>
            (t.tiers ?? []).flatMap((tier) => {
              const checked = normalizeAIRebateValueChecked("percent_of_spend", tier.rebateValue)
              return checked.subOnePercent === null
                ? []
                : [subOnePercentRebateMessage(t.termName, tier.tierNumber, checked.subOnePercent)]
            }),
          )
        if (subOnePercentNotes.length > 0) {
          toast.warning(subOnePercentNotes.join(" "), { duration: 20_000 })
        }
        setDetectedVendorName(extracted.vendorName?.trim() || null)
        setExtractedSpendTiers(extractedTiers)
        const totalTierCount = (extracted.terms ?? []).reduce(
          (n, t) => n + (t.tiers?.length ?? 0),
          0,
        )
        if (totalTierCount > 0 && extractedTiers.length === 0) {
          toast.info(
            "Rebate tiers found, but none are spend-dollar tiers — the 12-month projection covers spend-rebate ladders only.",
          )
        }

        setLookbackLoading(true)
        setLookback(null)
        lookbackRequestedVendorRef.current = selectedVendorId
        let trailingSpend = 0
        let lookbackResult: VendorLookbackComparison | null = null
        try {
          const lb = await getVendorLookbackComparison({
            vendorId: selectedVendorId,
            vendorName: extracted.vendorName ?? null,
            extractedTiers,
          })
          if (resetGenRef.current !== gen) return
          setLookback(lb)
          lookbackResult = lb
          trailingSpend = lb.trailing12moSpend
          if (!selectedVendorIdRef.current && lb.vendorId) {
            const inList = vendors.some((v) => v.id === lb.vendorId)
            const byName = inList
              ? null
              : matchVendorOptionByName(vendors, lb.vendorName)
            if (inList) onVendorChange(lb.vendorId)
            else if (byName) onVendorChange(byName.id)
          }
        } catch (err) {
          if (resetGenRef.current !== gen) return
          toast.error(
            clientErrorMessage(err, "12-month lookback failed"),
          )
        } finally {
          setLookbackLoading(false)
        }

        const currentSpend =
          trailingSpend > 0 ? trailingSpend : (extracted.totalValue ?? 0)
        const input = buildScoringInput(
          extracted,
          currentSpend,
          priceVsMarketFromAnalysis(pricingAnalysisRef.current),
        )

        const result = await analyzeMutation.mutateAsync(input)
        if (resetGenRef.current !== gen) return

        const scored: ScoredProposal = {
          id: `upl-${Date.now().toString(36)}`,
          vendorName: extracted.vendorName || "Unknown vendor",
          createdAt: new Date().toISOString(),
          source: "upload",
          input,
          result,
          clauseAnalysis: null,
          signals: {
            lookback: lookbackSignalFrom(lookbackResult),
            pricing: pricingSignalFrom(pricingAnalysisRef.current),
            legal: null,
          },
        }
        onProposalScored(scored)
        onPhaseChange("complete")
        toast.success("Proposal scored")

        const pdfText = json.pdfText?.trim() ?? ""
        if (pdfText.length > 0) {
          try {
            const contractName =
              extracted.contractName ||
              extracted.vendorName ||
              file.name.replace(/\.pdf$/i, "")
            const variant =
              variantOverride === "auto"
                ? deriveContractVariant(extracted)
                : variantOverride
            const canonical = await canonicalMutation.mutateAsync({
              pdfText,
              side,
              contractVariant: variant,
              contractName,
            })
            if (resetGenRef.current !== gen) return
            setCanonicalResult(canonical)
            onProposalScored({
              ...scored,
              signals: {
                lookback: scored.signals?.lookback ?? null,
                pricing: scored.signals?.pricing ?? null,
                legal: legalSignalFrom(canonical),
              },
            })
            toast.success(
              `Legal scan: ${canonical.extractedClauseCount} clause${
                canonical.extractedClauseCount === 1 ? "" : "s"
              } checked`,
            )
          } catch {
          }
        } else {
          toast.message(
            "PDF had no recoverable text layer — paste the contract text under Advanced to run the legal scan.",
          )
        }
      } catch (err) {
        if (resetGenRef.current !== gen) return
        const msg = clientErrorMessage(err, "Analysis failed")
        toast.error(msg)
        onPhaseChange("error")
      }
    },
    [
      analyzeMutation,
      canonicalMutation,
      variantOverride,
      onPhaseChange,
      onProposalScored,
      onVendorChange,
      selectedVendorId,
      side,
      vendors,
      resetGenRef,
      selectedVendorIdRef,
      lookbackRequestedVendorRef,
      pricingAnalysisRef,
    ],
  )

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      const file = e.dataTransfer.files[0]
      if (file) void handleFile(file)
    },
    [handleFile],
  )

  const onBrowse = useCallback(() => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = ".pdf"
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (file) void handleFile(file)
    }
    input.click()
  }, [handleFile])

  useEffect(() => {
    if (!selectedVendorId || !extractedSpendTiers) return
    if (lookbackLoading) return
    if (lookback?.vendorId === selectedVendorId) return
    if (lookbackRequestedVendorRef.current === selectedVendorId) return
    lookbackRequestedVendorRef.current = selectedVendorId
    const gen = resetGenRef.current
    setLookbackLoading(true)
    getVendorLookbackComparison({
      vendorId: selectedVendorId,
      extractedTiers: extractedSpendTiers,
    })
      .then((result) => {
        if (resetGenRef.current === gen) setLookback(result)
      })
      .catch((err) => {
        if (resetGenRef.current !== gen) return
        toast.error(
          clientErrorMessage(err, "12-month lookback failed"),
        )
      })
      .finally(() => {
        if (resetGenRef.current === gen) setLookbackLoading(false)
      })
  }, [
    selectedVendorId,
    extractedSpendTiers,
    lookback,
    lookbackLoading,
    lookbackRequestedVendorRef,
    resetGenRef,
  ])

  const resetPdfAnalysis = useCallback(() => {
    setClauseAnalysis(null)
    setUploadedFileName(null)
    setClauseText("")
    setSide("FACILITY")
    setVariantOverride("auto")
    setCanonicalResult(null)
    setLookback(null)
    setLookbackLoading(false)
    setDetectedVendorName(null)
    setExtractedSpendTiers(null)
    lookbackRequestedVendorRef.current = null
  }, [lookbackRequestedVendorRef])

  return {
    isDragging,
    setIsDragging,
    clauseAnalysis,
    uploadedFileName,
    clauseText,
    setClauseText,
    side,
    setSide,
    variantOverride,
    setVariantOverride,
    canonicalResult,
    lookback,
    lookbackLoading,
    detectedVendorName,
    handleAnalyzeClauses,
    onDrop,
    onBrowse,
    resetPdfAnalysis,
  }
}
