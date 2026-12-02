"use client"

import { useCallback, useMemo } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { AlertTriangle, Loader2, Printer, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import type { AnalysisPhase, ScoredProposal, VendorOption } from "./types"
import {
  useAnalyzePDFClauses,
  useAnalyzeProspectiveProposal,
  useExtractAndAnalyzeCanonical,
} from "./hooks"
import { ScoredProposalCard } from "./scored-proposal-card"
import { CogSpendPatternCard } from "./cog-spend-pattern-card"
import { PdfClauseAnalyzerPanel } from "./pdf-clause-analyzer-panel"
import { CanonicalClauseAnalyzerPanel } from "./canonical-clause-analyzer-panel"
import { ProposalLookbackCard } from "./proposal-lookback-card"
import { ProposalPricingAskCard } from "./proposal-pricing-ask-card"
import { ProposalVerdictCard } from "./proposal-verdict-card"
import { ProposalReportPrint } from "./proposal-report-print"
import {
  resolveAnalysisVendorId,
  vendorNamesLooselyMatch,
} from "@/lib/prospective-analysis/analysis-vendor"
import { synthesizeProposalVerdict } from "@/lib/prospective-analysis/proposal-verdict"
import { useAnalysisSessionRefs } from "./upload-proposal/analysis-session"
import {
  legalSignalFrom,
  lookbackSignalFrom,
  pricingSignalFrom,
} from "./upload-proposal/verdict-signals"
import { usePricingAnalysis } from "./upload-proposal/use-pricing-analysis"
import { useProposalPdfAnalysis } from "./upload-proposal/use-proposal-pdf-analysis"
import { ProposalInputsCard } from "./upload-proposal/proposal-inputs-card"

interface UploadProposalTabProps {
  vendors: VendorOption[]
  selectedVendorId: string | null
  onVendorChange: (vendorId: string | null) => void
  onProposalScored: (proposal: ScoredProposal) => void
  lastScored: ScoredProposal | null
  phase: AnalysisPhase
  onPhaseChange: (phase: AnalysisPhase) => void
  onReset?: () => void
}

export function UploadProposalTab({
  vendors,
  selectedVendorId,
  onVendorChange,
  onProposalScored,
  lastScored,
  phase,
  onPhaseChange,
  onReset,
}: UploadProposalTabProps) {
  const session = useAnalysisSessionRefs({
    selectedVendorId,
    lastScored,
    onProposalScored,
  })

  const analyzeMutation = useAnalyzeProspectiveProposal()
  const clauseMutation = useAnalyzePDFClauses()
  const canonicalMutation = useExtractAndAnalyzeCanonical()

  const {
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
  } = useProposalPdfAnalysis({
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
  })

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.id === selectedVendorId) ?? null,
    [vendors, selectedVendorId],
  )
  const analysisVendorId = resolveAnalysisVendorId(
    selectedVendorId,
    lookback?.vendorId ?? null,
  )
  const analysisVendorName = selectedVendor
    ? (selectedVendor.displayName ?? selectedVendor.name)
    : (lookback?.vendorName ?? lastScored?.vendorName ?? null)
  const vendorConflict = Boolean(
    selectedVendor &&
      detectedVendorName &&
      !vendorNamesLooselyMatch(detectedVendorName, selectedVendor.name) &&
      !vendorNamesLooselyMatch(detectedVendorName, selectedVendor.displayName),
  )

  const {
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
  } = usePricingAnalysis({
    session,
    vendors,
    lookback,
    analysisVendorId,
    analyzeMutation,
  })

  const isAnalyzing = phase === "analyzing"

  const verdict = useMemo(() => {
    if (!lastScored) return null
    const lb =
      lookbackSignalFrom(lookback) ?? lastScored.signals?.lookback ?? null
    const legal =
      legalSignalFrom(canonicalResult) ?? lastScored.signals?.legal ?? null
    const pricing =
      pricingSignalFrom(pricingAnalysis) ?? lastScored.signals?.pricing ?? null
    return synthesizeProposalVerdict({
      scoreOverall: lastScored.result.scores.overall,
      scoreVerdict: lastScored.result.recommendation.verdict,
      pricing,
      lookback: lb,
      legal,
    })
  }, [lastScored, lookback, canonicalResult, pricingAnalysis])

  const hasAnalysis = Boolean(
    lastScored || pricingAnalysis || canonicalResult || clauseAnalysis || lookback,
  )

  const handleStartOver = useCallback(() => {
    session.bumpResetGeneration()
    resetPdfAnalysis()
    resetPricingAnalysis()
    onReset?.()
    onPhaseChange("idle")
    toast.success("Analysis cleared — drop a new contract PDF to start over")
  }, [session, resetPdfAnalysis, resetPricingAnalysis, onReset, onPhaseChange])

  return (
    <>
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 print:hidden">
      <div className="lg:col-span-2 space-y-6">
        <ProposalInputsCard
          vendors={vendors}
          selectedVendorId={selectedVendorId}
          onVendorChange={onVendorChange}
          vendorConflict={vendorConflict}
          detectedVendorName={detectedVendorName}
          analysisVendorName={analysisVendorName}
          isAnalyzing={isAnalyzing}
          isDragging={isDragging}
          setIsDragging={setIsDragging}
          onDrop={onDrop}
          onBrowse={onBrowse}
          uploadedFileName={uploadedFileName}
          pricingAnalyzing={pricingAnalyzing}
          pricingPhase={pricingPhase}
          pricingMatchCount={pricingMatchCount}
          pricingFileName={pricingFileName}
          handlePricingFile={handlePricingFile}
          mappingFallbackRef={mappingFallbackRef}
          handleMappedPricingImport={handleMappedPricingImport}
          side={side}
          setSide={setSide}
          variantOverride={variantOverride}
          setVariantOverride={setVariantOverride}
          clauseText={clauseText}
          setClauseText={setClauseText}
          handleAnalyzeClauses={handleAnalyzeClauses}
          clausePending={clauseMutation.isPending}
          canonicalPending={canonicalMutation.isPending}
        />

        {hasAnalysis ? (
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.print()}
            >
              <Printer className="mr-1.5 h-3.5 w-3.5" />
              Export report
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm">
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  Start over
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Clear upload evaluations?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This clears the verdict, scoring, lookback, price-file
                    comparison, and legal scan — and deletes{" "}
                    <strong>
                      every saved upload evaluation for your facility
                    </strong>
                    , including ones saved by teammates in earlier sessions.
                    Manually-entered evaluations are kept. Export the report
                    first if you want to keep it.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleStartOver}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  >
                    Clear and start over
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        ) : null}

        {verdict && lastScored ? (
          <ProposalVerdictCard
            verdict={verdict}
            vendorName={analysisVendorName ?? lastScored.vendorName}
          />
        ) : null}

        {lastScored ? <ScoredProposalCard proposal={lastScored} /> : null}

        {lastScored ? (
          <ProposalLookbackCard
            lookback={lookback}
            isLoading={lookbackLoading}
          />
        ) : null}

        {pricingVendorMismatch && pricingAnalysis ? (
          <Alert className="border-amber-500/40 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <AlertTitle>
              Price file doesn&rsquo;t match {pricingVendorMismatch.vendorName}
              &rsquo;s purchase history
            </AlertTitle>
            <AlertDescription className="text-amber-800 dark:text-amber-300">
              <p>
                None of the price file&rsquo;s items match{" "}
                {pricingVendorMismatch.vendorName}&rsquo;s purchase history —
                check the Vendor selection. The price file may belong to a
                different vendor.
                {pricingVendorMismatch.matchesOtherVendor
                  ? " These items DO appear in your COG history under a different vendor — the Vendor selection above is almost certainly wrong for this file."
                  : ""}
              </p>
            </AlertDescription>
          </Alert>
        ) : null}

        {lastScored || pricingAnalysis ? (
          <ProposalPricingAskCard
            analysis={pricingAnalysis}
            fileName={pricingFileName}
            isAnalyzing={pricingAnalyzing}
            onFile={(f) => void handlePricingFile(f)}
          />
        ) : null}

        {canonicalResult ? (
          <CanonicalClauseAnalyzerPanel
            result={canonicalResult.analysis}
            extractedClauseCount={canonicalResult.extractedClauseCount}
            truncated={canonicalResult.truncated}
          />
        ) : canonicalMutation.isPending ? (
          <Card>
            <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Scanning contract language…
            </CardContent>
          </Card>
        ) : null}

        {clauseAnalysis ? (
          <PdfClauseAnalyzerPanel
            analysis={clauseAnalysis}
            fileName={uploadedFileName ?? undefined}
          />
        ) : null}
      </div>

      <div className="space-y-6">
        <CogSpendPatternCard
          vendorId={analysisVendorId}
          vendorName={analysisVendorName ?? undefined}
        />
      </div>
    </div>

    {hasAnalysis ? (
      <ProposalReportPrint
        vendorName={analysisVendorName}
        contractFileName={uploadedFileName}
        pricingFileName={pricingFileName}
        verdict={verdict}
        scored={lastScored}
        lookback={lookback}
        pricing={pricingAnalysis}
        legal={canonicalResult?.analysis ?? null}
      />
    ) : null}
    </>
  )
}
