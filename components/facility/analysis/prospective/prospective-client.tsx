"use client"

import { useCanMutate } from "@/components/shared/auth/access-context"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import type {
  AnalysisPhase,
  PricingFileAnalysisRecord,
  ProspectiveTabId,
  ScoredProposal,
  VendorOption,
} from "./types"
import { isUnsavedEvaluationId } from "./types"
import { ProspectiveTabs } from "./prospective-tabs"
import { usePersistedState } from "@/hooks/use-persisted-state"
import {
  useProposalEvaluations,
  useSaveProposalEvaluation,
  useUpdateProposalEvaluation,
  useDeleteProposalEvaluation,
  useDeleteProposalEvaluationsBySource,
} from "@/hooks/use-proposal-evaluations"

interface ProspectiveClientProps {
  facilityId: string
  vendors: VendorOption[]
  initialCompareId: string | null
  initialVendorId: string | null
  initialTab: string | null
}

export const VALID_TABS: ProspectiveTabId[] = [
  "upload",
  "manual",
  "proposals",
  "pricing",
  "compare",
]

function asTab(value: string | null): ProspectiveTabId {
  if (value && (VALID_TABS as readonly string[]).includes(value)) {
    return value as ProspectiveTabId
  }
  return "upload"
}

export function ProspectiveClient({
  facilityId,
  vendors,
  initialCompareId,
  initialVendorId,
  initialTab,
}: ProspectiveClientProps) {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [activeTab, setActiveTab] = useState<ProspectiveTabId>(() =>
    asTab(initialTab ?? (initialCompareId ? "compare" : null)),
  )
  const { data: evaluations } = useProposalEvaluations()
  const scoredProposals = useMemo<ScoredProposal[]>(
    () => evaluations ?? [],
    [evaluations],
  )
  const canMutate = useCanMutate()
  const { mutateAsync: saveEvaluationAsync } = useSaveProposalEvaluation()
  const { mutate: updateEvaluation } = useUpdateProposalEvaluation()
  const { mutate: deleteEvaluation } = useDeleteProposalEvaluation()
  const { mutate: deleteEvaluationsBySource } =
    useDeleteProposalEvaluationsBySource()
  const [lastScored, setLastScored] = useState<ScoredProposal | null>(null)
  const savedIdRef = useRef<{ clientId: string; serverId: string } | null>(
    null,
  )
  const pendingSaveRef = useRef<{
    clientId: string
    promise: Promise<{ id: string } | null>
  } | null>(null)
  const [rerunTarget, setRerunTarget] = useState<ScoredProposal | null>(null)
  const [pricingAnalyses, setPricingAnalyses] = usePersistedState<
    PricingFileAnalysisRecord[]
  >(`tydei:prospective:pricing:${facilityId}`, [])
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(
    initialVendorId,
  )
  const [comparisonSelection, setComparisonSelection] = useState<string[]>(
    initialCompareId ? [initialCompareId] : [],
  )
  const [phase, setPhase] = useState<AnalysisPhase>("idle")

  const latestScored =
    lastScored ?? (scoredProposals.length > 0 ? scoredProposals[0]! : null)

  useEffect(() => {
    const current = searchParams?.get("tab")
    if (current !== activeTab) {
      const params = new URLSearchParams(searchParams?.toString() ?? "")
      params.set("tab", activeTab)
      router.replace(`?${params.toString()}`, { scroll: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab])

  const handleProposalScored = useCallback(
    (p: ScoredProposal, editingId?: string) => {
      setLastScored(p)
      if (!canMutate) return
      const payload = {
        vendorName: p.vendorName,
        source: p.source,
        input: p.input,
        result: p.result,
        clauseAnalysis: p.clauseAnalysis,
        signals: p.signals ?? null,
      }
      const targetId =
        editingId ??
        (!isUnsavedEvaluationId(p.id)
          ? p.id
          : savedIdRef.current?.clientId === p.id
            ? savedIdRef.current.serverId
            : undefined)
      if (targetId) {
        updateEvaluation({ id: targetId, input: payload })
        savedIdRef.current = { clientId: p.id, serverId: targetId }
      } else if (pendingSaveRef.current?.clientId === p.id) {
        const prior = pendingSaveRef.current.promise
        pendingSaveRef.current = {
          clientId: p.id,
          promise: prior.then((row) => {
            if (row) updateEvaluation({ id: row.id, input: payload })
            return row
          }),
        }
      } else {
        const promise = saveEvaluationAsync(payload)
          .then((row) => {
            savedIdRef.current = { clientId: p.id, serverId: row.id }
            setLastScored((prev) =>
              prev?.id === p.id
                ? { ...prev, id: row.id, createdAt: row.createdAt }
                : prev,
            )
            return row
          })
          .catch(() => null)
        pendingSaveRef.current = { clientId: p.id, promise }
      }
    },
    [canMutate, saveEvaluationAsync, updateEvaluation],
  )

  const handleRerun = useCallback((p: ScoredProposal) => {
    setRerunTarget(p)
    setActiveTab("manual")
  }, [])

  const handleCancelRerun = useCallback(() => {
    setRerunTarget(null)
  }, [])

  const handleTabChange = useCallback((tab: ProspectiveTabId) => {
    setRerunTarget((prev) => (tab === "manual" ? prev : null))
    setActiveTab(tab)
  }, [])

  const handleRemoveProposal = useCallback(
    (id: string) => {
      if (!canMutate) return
      deleteEvaluation(id)
      setComparisonSelection((prev) => prev.filter((x) => x !== id))
      setLastScored((prev) =>
        prev?.id === id || savedIdRef.current?.serverId === id ? null : prev,
      )
      setRerunTarget((prev) => (prev?.id === id ? null : prev))
    },
    [canMutate, deleteEvaluation],
  )

  const handleUploadReset = useCallback(() => {
    const removedIds = new Set(
      scoredProposals.filter((p) => p.source === "upload").map((p) => p.id),
    )
    if (canMutate) deleteEvaluationsBySource("upload")
    setComparisonSelection((prev) => prev.filter((id) => !removedIds.has(id)))
    setLastScored((prev) => (prev?.source === "upload" ? null : prev))
    setPhase("idle")
  }, [canMutate, scoredProposals, deleteEvaluationsBySource])

  const handlePricingAnalysisComplete = useCallback(
    (record: PricingFileAnalysisRecord) => {
      setPricingAnalyses((prev) => [record, ...prev])
    },
    [setPricingAnalyses],
  )

  const handleToggleCompare = useCallback((id: string) => {
    setComparisonSelection((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= 2) return prev
      return [...prev, id]
    })
  }, [])

  const handleOpenCompare = useCallback(() => {
    if (comparisonSelection.length === 2) {
      setActiveTab("compare")
    }
  }, [comparisonSelection.length])

  const handleClearCompare = useCallback(() => {
    setComparisonSelection([])
    setActiveTab("proposals")
  }, [])

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Evaluate Vendor Proposals</h1>
        <p className="text-muted-foreground">
          Score incoming vendor proposals, analyze pricing files against COG,
          and compare options side-by-side.
        </p>
      </div>

      <ProspectiveTabs
        activeTab={activeTab}
        onTabChange={handleTabChange}
        vendors={vendors}
        selectedVendorId={selectedVendorId}
        onVendorChange={setSelectedVendorId}
        scoredProposals={scoredProposals}
        latestScored={latestScored}
        onProposalScored={handleProposalScored}
        onRemoveProposal={handleRemoveProposal}
        rerunFrom={rerunTarget}
        onRerun={handleRerun}
        onCancelRerun={handleCancelRerun}
        onUploadReset={handleUploadReset}
        pricingAnalyses={pricingAnalyses}
        onPricingAnalysisComplete={handlePricingAnalysisComplete}
        comparisonSelection={comparisonSelection}
        onToggleCompare={handleToggleCompare}
        onOpenCompare={handleOpenCompare}
        onClearCompare={handleClearCompare}
        phase={phase}
        onPhaseChange={setPhase}
      />
    </div>
  )
}
