"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronUp, Download, Plus } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ProposalBuilder,
  type ProposalBuilderHandle,
} from "@/components/vendor/prospective/proposal-builder"
import { DealScorerSection } from "./DealScorerSection"
import {
  OpportunityEngineSection,
  type OppEngineHandoff,
  type OpportunityEngineExportHandle,
} from "./OpportunityEngineSection"
import { builderSessionKey } from "@/lib/prospective/builder-session"
import type { VendorProposal } from "@/lib/actions/prospective"
import { MutateOnly } from "@/components/shared/auth/can"

interface FacilityOption {
  id: string
  name: string
}

export function ProposalStepper({
  vendorId,
  facilities,
  proposals,
  initialDeal,
  preselectedProposalId = null,
  editingProposalId = null,
  builderSessionId = 0,
  showBuilderInitially = false,
  onBuilderClosed,
  onProposalCreated,
}: {
  vendorId: string
  facilities: FacilityOption[]
  proposals: VendorProposal[]
  initialDeal?: OppEngineHandoff | null
  preselectedProposalId?: string | null
  editingProposalId?: string | null
  builderSessionId?: number
  showBuilderInitially?: boolean
  onBuilderClosed?: () => void
  onProposalCreated?: (proposal: VendorProposal) => void
}) {
  const [builderOpen, setBuilderOpen] = useState(
    showBuilderInitially || Boolean(editingProposalId),
  )
  const [analyzedDeal, setAnalyzedDeal] = useState<OppEngineHandoff | null>(
    null,
  )
  const builderRef = useRef<ProposalBuilderHandle>(null)
  const [bridgedProposalId, setBridgedProposalId] = useState<string | null>(null)
  const [attachedProposalId, setAttachedProposalId] = useState<string | null>(
    null,
  )

  const builderKey = builderSessionKey(editingProposalId, builderSessionId)
  const [sessionMark, setSessionMark] = useState(builderKey)
  if (sessionMark !== builderKey) {
    setSessionMark(builderKey)
    setBridgedProposalId(null)
    setAttachedProposalId(null)
    setAnalyzedDeal(null)
  }

  const opportunityDeal = analyzedDeal ?? initialDeal ?? null

  const [builderDraft, setBuilderDraft] = useState<{
    productCategories: string[]
    facilityId: string | null
    facilityName: string | null
  }>({ productCategories: [], facilityId: null, facilityName: null })
  const workspaceFacilityId =
    builderDraft.facilityId ??
    analyzedDeal?.facilityId ??
    initialDeal?.facilityId ??
    null

  const builderCommand = { editingProposalId, showBuilderInitially, builderSessionId }
  const [lastBuilderCommand, setLastBuilderCommand] = useState(builderCommand)
  if (
    lastBuilderCommand.editingProposalId !== editingProposalId ||
    lastBuilderCommand.showBuilderInitially !== showBuilderInitially ||
    lastBuilderCommand.builderSessionId !== builderSessionId
  ) {
    setLastBuilderCommand(builderCommand)
    if (editingProposalId || showBuilderInitially) setBuilderOpen(true)
  }

  const exportRef = useRef<OpportunityEngineExportHandle>(null)

  const engineRef = useRef<HTMLElement | null>(null)
  const lastDealRef = useRef<string | null>(initialDeal?.proposalId ?? null)
  useEffect(() => {
    if (initialDeal && lastDealRef.current !== initialDeal.proposalId) {
      lastDealRef.current = initialDeal.proposalId
      engineRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }, [initialDeal])

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Build the proposal, score the deal, model the opportunity — then
          export the report.
        </p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="shrink-0 gap-1.5">
              <Download className="h-4 w-4" />
              Export
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Internal (vendor)</DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={() => void exportRef.current?.exportPdf("internal")}
            >
              Export PDF — internal
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => exportRef.current?.exportCsv("internal")}
            >
              Export CSV — internal
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>For the facility</DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={() => void exportRef.current?.exportPdf("facility")}
            >
              Export PDF — facility proposal
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => exportRef.current?.exportCsv("facility")}
            >
              Export CSV — facility proposal
            </DropdownMenuItem>
            <MutateOnly>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  if (!exportRef.current?.saveToProposal()) {
                    toast.error(
                      "Attach the deal to a saved proposal first (save it above, then Analyze).",
                    )
                  }
                }}
              >
                Save opportunity to proposal
              </DropdownMenuItem>
            </MutateOnly>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <section className="space-y-3">
        <button
          type="button"
          className="flex w-full items-center justify-between text-left"
          onClick={() => setBuilderOpen((v) => !v)}
        >
          <StepHeader
            num={1}
            title={editingProposalId ? "Edit the proposal" : "Build the proposal"}
            desc="Facility, products, categories, and terms"
          />
          {builderOpen ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : (
            <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
              <Plus className="h-4 w-4" /> Open
            </span>
          )}
        </button>
        {builderOpen ? (
          <div className="rounded-lg border p-4">
            <ProposalBuilder
              key={builderKey}
              ref={builderRef}
              vendorId={vendorId}
              facilities={facilities}
              editingProposalId={editingProposalId}
              embedded
              onDraftChange={setBuilderDraft}
              onAutoAttach={(p) => {
                setBridgedProposalId(p.id)
                onProposalCreated?.(p)
              }}
              onClose={() => {
                setBuilderOpen(false)
                onBuilderClosed?.()
              }}
            />
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <StepHeader
          num={2}
          title="Score the deal"
          desc="Set Floor / Target / Ask per product, then Analyze — it saves and scores in one step"
        />
      <DealScorerSection
        key={builderKey}
        vendorId={vendorId}
        facilities={facilities}
        proposals={proposals}
        builderCategories={builderDraft.productCategories}
        builderFacilityId={builderDraft.facilityId}
        onDealAnalyzed={(deal) => {
          setAnalyzedDeal(deal)
          engineRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          })
        }}
        preselectedProposalId={preselectedProposalId ?? bridgedProposalId}
        onProposalAttached={setAttachedProposalId}
        embedded
        beforeAnalyze={async () => {
          if (bridgedProposalId || preselectedProposalId) return null
          if (!builderRef.current?.hasContent()) {
            toast.error(
              "Save the proposal first — open step 1, fill in the facility and products, then Save proposal.",
            )
            return "abort"
          }
          const p = await builderRef.current.submit()
          if (!p) return "abort"
          return { proposalId: p.id, facilityId: p.facilityIds[0] ?? null }
        }}
      />
      </section>

      <section className="space-y-3" ref={engineRef}>
        <StepHeader
          num={3}
          title="Opportunity & report"
          desc="Model the scenario levers and export the deal report"
        />
        <OpportunityEngineSection
          key={builderKey}
          ref={exportRef}
          vendorId={vendorId}
          facilities={facilities}
          initialDeal={opportunityDeal}
          attachedProposalId={attachedProposalId}
          lockedFacilityId={workspaceFacilityId}
        />
      </section>
    </div>
  )
}

function StepHeader({
  num,
  title,
  desc,
}: {
  num: number
  title: string
  desc: string
}) {
  return (
    <span className="flex items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
        {num}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold leading-tight">
          {title}
        </span>
        <span className="block text-xs text-muted-foreground">{desc}</span>
      </span>
    </span>
  )
}
