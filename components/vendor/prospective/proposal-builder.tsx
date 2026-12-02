"use client"

import { useEffect, useMemo, useRef, useState, useCallback, forwardRef, useImperativeHandle } from "react"
import { Separator } from "@/components/ui/separator"
import { toast } from "sonner"
import {
  useCreateProposal,
  useUpdateProposal,
  useVendorProposalDetail,
} from "@/hooks/use-prospective"
import { useMyVendorDivisions } from "@/hooks/use-divisions"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Save } from "lucide-react"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import type { ProposedPricingItem, VendorProposal } from "@/lib/actions/prospective"
import { DealScoreView } from "./deal-score-view"
import type { DealScore } from "@/lib/actions/prospective"

import { ProposalHeader } from "./builder/proposal-header"
import { FacilitySelector } from "./builder/facility-selector"
import { ContractParameters } from "./builder/contract-parameters"
import { DealNotes } from "./builder/deal-notes"
import { ProductsSection } from "./builder/products-section"
import { ContractTerms } from "./builder/contract-terms"
import { ProposalActions } from "./builder/proposal-actions"
import {
  handlePricingRowsImport,
  handleUsageRowsImport,
  generateTermsFromNotes,
} from "./builder/file-handlers"
import type { ResolvedMapping } from "@/components/shared/uploads/field-spec"
import { estimateProposalTerms } from "@/lib/prospective-analysis/proposal-term-estimate"
import { resolveProposalPersistTarget } from "@/lib/prospective/builder-session"
import type {
  NewProposalState,
  ProspectiveFacility,
  ProspectiveTerm,
  TermSuggestionsState,
  FileUploadProgressState,
} from "./builder/types"
import { PRODUCT_CATEGORIES } from "./builder/types"

interface ProposalBuilderProps {
  vendorId: string
  facilities: { id: string; name: string }[]
  editingProposalId?: string | null
  onClose?: () => void
  onProposalCreated?: (proposal: VendorProposal) => void
  embedded?: boolean
  onAutoAttach?: (proposal: VendorProposal) => void
  onDraftChange?: (draft: {
    productCategories: string[]
    facilityId: string | null
    facilityName: string | null
  }) => void
}

export interface ProposalBuilderHandle {
  submit: () => Promise<VendorProposal | null>
  hasContent: () => boolean
}

export const ProposalBuilder = forwardRef<
  ProposalBuilderHandle,
  ProposalBuilderProps
>(function ProposalBuilder(
  { vendorId, facilities, editingProposalId, onClose, onProposalCreated, embedded = false, onAutoAttach, onDraftChange },
  ref,
) {
  const createMutation = useCreateProposal()
  const updateMutation = useUpdateProposal()
  const { data: editDetail, isFetching: editDetailFetching } =
    useVendorProposalDetail(editingProposalId ?? null)
  const { data: myDivisions } = useMyVendorDivisions()
  const [vendorDivisionId, setVendorDivisionId] = useState<string>("")
  const showDivisionPicker =
    !editingProposalId &&
    (myDivisions?.restricted ?? false) &&
    (myDivisions?.divisions.length ?? 0) >= 2
  const [score] = useState<DealScore | null>(null)

  const [customFacilities, setCustomFacilities] = useState<ProspectiveFacility[]>([])
  const [customCategories, setCustomCategories] = useState<string[]>([])
  const [showAddFacility, setShowAddFacility] = useState(false)
  const [showAddCategory, setShowAddCategory] = useState(false)
  const [newFacilityName, setNewFacilityName] = useState("")
  const [newCategoryName, setNewCategoryName] = useState("")

  const allFacilities = [...facilities, ...customFacilities]
  const allCategories = [...PRODUCT_CATEGORIES, ...customCategories]

  const [fileUploadProgress, setFileUploadProgress] = useState<FileUploadProgressState>({
    isLoading: false, type: null, progress: 0, message: "",
  })

  const [termSuggestions, setTermSuggestions] = useState<TermSuggestionsState>({
    data: null,
  })

  const [newProposal, setNewProposal] = useState<NewProposalState>({
    proposalName: "",
    facilityId: "",
    facilityName: "",
    isMultiFacility: false,
    facilities: [],
    productCategory: "",
    productCategories: [],
    isGrouped: false,
    groupName: "",
    contractLength: 24,
    projectedSpend: 0,
    projectedVolume: 0,
    totalOpportunity: 0,
    terms: [],
    products: [],
    marketShareCommitment: 50,
    gpoFee: 3,
    aiNotes: "",
  })

  const onDraftChangeRef = useRef(onDraftChange)
  onDraftChangeRef.current = onDraftChange
  const draftCategoriesKey = [
    newProposal.productCategory,
    ...newProposal.productCategories,
  ]
    .filter(Boolean)
    .join(" ")
  useEffect(() => {
    const cats = Array.from(
      new Set(
        [newProposal.productCategory, ...newProposal.productCategories].filter(
          Boolean,
        ),
      ),
    )
    onDraftChangeRef.current?.({
      productCategories: cats,
      facilityId: newProposal.facilityId || null,
      facilityName: newProposal.facilityName || null,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftCategoriesKey, newProposal.facilityId, newProposal.facilityName])

  const hydratedRef = useRef<string | null>(null)
  useEffect(() => {
    if (
      !editingProposalId ||
      !editDetail ||
      editDetailFetching ||
      hydratedRef.current === editingProposalId
    )
      return
    hydratedRef.current = editingProposalId
    setNewProposal((prev) => ({
      ...prev,
      proposalName: editDetail.name ?? "",
      facilityId: editDetail.facilities[0]?.id ?? "",
      facilityName: editDetail.facilities[0]?.name ?? "",
      isMultiFacility: editDetail.facilities.length > 1,
      facilities: editDetail.facilities.map((f) => ({ id: f.id, name: f.name })),
      productCategory: editDetail.productCategories?.[0] ?? "",
      productCategories: editDetail.productCategories ?? [],
      isGrouped: Boolean(editDetail.divisions && editDetail.divisions.length > 0),
      divisions: editDetail.divisions ?? [],
      contractLength: editDetail.contractLengthMonths ?? prev.contractLength,
      startDate: editDetail.startDate ?? prev.startDate,
      paymentTerms: editDetail.paymentTerms ?? prev.paymentTerms,
      projectedSpend: editDetail.projectedSpend ?? 0,
      projectedVolume: editDetail.projectedVolume ?? 0,
      marketShareCommitment: editDetail.marketShareCommitment ?? prev.marketShareCommitment,
      gpoFee: editDetail.gpoFee ?? prev.gpoFee,
      aiNotes: editDetail.aiNotes ?? "",
      products: (editDetail.pricingItems ?? []).map((it) => ({
        benchmarkId: "",
        productName: it.description ?? "",
        refNumber: it.vendorItemNo ?? undefined,
        proposedPrice: it.proposedPrice,
        currentPrice: it.currentPrice,
        projectedVolume: it.quantity ?? 0,
      })),
      terms: (editDetail.terms ?? []).map((t) => ({
        id: crypto.randomUUID(),
        termType: (t.termType as ProspectiveTerm["termType"]) ?? "spend_rebate",
        name: t.name ?? "",
        targetType: (t.targetType as ProspectiveTerm["targetType"]) ?? "spend",
        targetValue: t.targetValue ?? 0,
        rebatePercent: t.rebatePercent ?? 0,
        rebateType: t.rebateType ?? "percent",
        tiers: (t.tiers ?? []).map((tier) => ({
          _uid: crypto.randomUUID(),
          min: tier.min ?? 0,
          max: tier.max,
          value: tier.value ?? 0,
        })),
      })),
    }))
  }, [editingProposalId, editDetail, editDetailFetching])

  const addTerm = () => {
    const newTerm: ProspectiveTerm = {
      id: crypto.randomUUID(),
      termType: "spend_rebate",
      name: "",
      targetType: "spend",
      targetValue: 0,
      rebatePercent: 0,
      rebateType: "percent",
      tiers: [],
    }
    setNewProposal(prev => ({ ...prev, terms: [...prev.terms, newTerm] }))
  }

  const removeTerm = (termId: string) => {
    setNewProposal(prev => ({ ...prev, terms: prev.terms.filter(t => t.id !== termId) }))
  }

  const updateTerm = (termId: string, updates: Partial<ProspectiveTerm>) => {
    setNewProposal(prev => ({
      ...prev,
      terms: prev.terms.map(t => t.id === termId ? { ...t, ...updates } : t),
    }))
  }

  const removeProductFromProposal = (benchmarkId: string) => {
    setNewProposal(prev => {
      const product = prev.products.find(p => p.benchmarkId === benchmarkId)
      return {
        ...prev,
        products: prev.products.filter(p => p.benchmarkId !== benchmarkId),
        projectedVolume: prev.projectedVolume - (product?.projectedVolume || 0),
      }
    })
  }

  const handlePricingImport = (
    rows: Record<string, string>[],
    mapping: ResolvedMapping,
    meta: { fileName: string; headers: string[] },
  ) =>
    handlePricingRowsImport(
      meta.headers,
      rows,
      mapping,
      setFileUploadProgress,
      setNewProposal,
      setCustomCategories,
    )

  const handleUsageImport = (
    rows: Record<string, string>[],
    mapping: ResolvedMapping,
    meta: { fileName: string; headers: string[] },
  ) =>
    handleUsageRowsImport(
      meta.headers,
      rows,
      mapping,
      setFileUploadProgress,
      setNewProposal,
    )

  const handleGenerateTermsFromNotes = useCallback(() => {
    const suggestions = generateTermsFromNotes(newProposal, setNewProposal)
    setTermSuggestions({ data: suggestions })
  }, [newProposal])

  const termEstimate = useMemo(
    () =>
      estimateProposalTerms(
        newProposal.terms.map((t) => ({
          termType: t.termType,
          name: t.name,
          targetType: t.targetType,
          targetValue: t.targetValue,
          rebatePercent: t.rebatePercent,
          rebateType: t.rebateType,
          tiers: t.tiers.map(({ min, max, value }) => ({ min, max, value })),
        })),
        newProposal.projectedSpend,
        newProposal.projectedVolume,
      ),
    [newProposal.terms, newProposal.projectedSpend, newProposal.projectedVolume],
  )

  const resetForm = () => {
    setNewProposal({
      proposalName: "",
      facilityId: "",
      facilityName: "",
      isMultiFacility: false,
      facilities: [],
      productCategory: "",
      productCategories: [],
      isGrouped: false,
      groupName: "",
      contractLength: 24,
      projectedSpend: 0,
      projectedVolume: 0,
      totalOpportunity: 0,
      terms: [],
      products: [],
      marketShareCommitment: 50,
      gpoFee: 3,
      aiNotes: "",
    })
    createdIdRef.current = null
  }
  const handleResetAndClose = () => {
    resetForm()
    onClose?.()
  }

  const createdIdRef = useRef<string | null>(null)

  const persist = async (): Promise<VendorProposal | null> => {
    if (!newProposal.productCategory && newProposal.productCategories.length === 0) {
      toast.error("Please select at least one product category")
      return null
    }

    const facilityIds: string[] = []
    if (newProposal.facilityId) facilityIds.push(newProposal.facilityId)
    if (newProposal.isMultiFacility) {
      for (const f of newProposal.facilities) {
        if (!facilityIds.includes(f.id)) facilityIds.push(f.id)
      }
    }

    const pricingItems: ProposedPricingItem[] = newProposal.products
      .filter(p => p.proposedPrice > 0)
      .map(p => ({
        vendorItemNo: p.refNumber || p.benchmarkId,
        description: p.productName,
        proposedPrice: p.proposedPrice,
        currentPrice: p.currentPrice,
        costBasis: p.costBasis,
        quantity: p.projectedVolume || 1,
      }))

    if (pricingItems.length === 0) {
      toast.error("Please add at least one product with pricing")
      return null
    }

    try {
      const payload = {
        name: newProposal.proposalName.trim() || undefined,
        facilityIds: facilityIds.length > 0 ? facilityIds : ["none"],
        pricingItems,
        terms: {
          contractLength: newProposal.contractLength,
          startDate:
            newProposal.startDate ?? new Date().toISOString().split("T")[0]!,
          paymentTerms: newProposal.paymentTerms,
          notes: newProposal.aiNotes || undefined,
        },
        productCategories:
          newProposal.productCategories.length > 0
            ? newProposal.productCategories
            : newProposal.productCategory
              ? [newProposal.productCategory]
              : undefined,
        divisions:
          newProposal.divisions && newProposal.divisions.length > 0
            ? newProposal.divisions
            : undefined,
        projectedSpend: newProposal.projectedSpend || undefined,
        projectedVolume: newProposal.projectedVolume || undefined,
        marketShareCommitment: newProposal.marketShareCommitment || undefined,
        gpoFee: newProposal.gpoFee || undefined,
        aiNotes: newProposal.aiNotes || undefined,
        proposalTerms:
          newProposal.terms.length > 0
            ? newProposal.terms.map((t) => ({
                termType: t.termType,
                name: t.name,
                targetType: t.targetType,
                targetValue: t.targetValue,
                rebatePercent: t.rebatePercent,
                rebateType: t.rebateType,
                tiers:
                  t.tiers.length > 0
                    ? t.tiers.map(({ min, max, value }) => ({ min, max, value }))
                    : undefined,
              }))
            : undefined,
      }
      const target = resolveProposalPersistTarget(
        editingProposalId,
        createdIdRef.current,
      )
      const created =
        target.mode === "update"
          ? await updateMutation.mutateAsync({
              proposalId: target.proposalId,
              ...payload,
            })
          : await createMutation.mutateAsync({
              vendorId,
              ...payload,
              vendorDivisionId: showDivisionPicker
                ? vendorDivisionId || (myDivisions?.divisions[0]?.id ?? null)
                : null,
            })
      createdIdRef.current = created.id
      return created
    } catch {
      return null
    }
  }

  const submitProposal = async () => {
    const created = await persist()
    if (!created) return
    resetForm()
    onProposalCreated?.(created)
  }

  useImperativeHandle(ref, () => ({
    submit: async () => {
      const created = await persist()
      if (created) onAutoAttach?.(created)
      return created
    },
    hasContent: () =>
      newProposal.products.length > 0 ||
      newProposal.productCategories.length > 0 ||
      Boolean(newProposal.facilityId),
  }))

  return (
    <div className="space-y-6">
      <ProposalHeader editingProposalId={editingProposalId} />

      <div className="space-y-6">
        <div className="space-y-1.5">
          <Label htmlFor="proposal-name">Proposal name</Label>
          <Input
            id="proposal-name"
            className="max-w-md"
            placeholder="e.g. Lighthouse TJA 2026 renewal"
            value={newProposal.proposalName}
            onChange={(e) =>
              setNewProposal((prev) => ({
                ...prev,
                proposalName: e.target.value,
              }))
            }
          />
          <p className="text-xs text-muted-foreground">
            Saved with the proposal and shown in your proposal lists. Left
            blank, a name is generated from the item count.
          </p>
        </div>

        <FacilitySelector
          newProposal={newProposal}
          setNewProposal={setNewProposal}
          allFacilities={allFacilities}
          allCategories={allCategories}
          showAddFacility={showAddFacility}
          setShowAddFacility={setShowAddFacility}
          newFacilityName={newFacilityName}
          setNewFacilityName={setNewFacilityName}
          showAddCategory={showAddCategory}
          setShowAddCategory={setShowAddCategory}
          newCategoryName={newCategoryName}
          setNewCategoryName={setNewCategoryName}
          setCustomFacilities={setCustomFacilities}
          setCustomCategories={setCustomCategories}
        />

        {showDivisionPicker ? (
          <div className="space-y-1.5">
            <Label htmlFor="proposal-division">Division</Label>
            <Select
              value={vendorDivisionId || (myDivisions?.divisions[0]?.id ?? "")}
              onValueChange={setVendorDivisionId}
            >
              <SelectTrigger id="proposal-division" className="w-[280px]">
                <SelectValue placeholder="Select a division" />
              </SelectTrigger>
              <SelectContent>
                {(myDivisions?.divisions ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              You belong to several divisions — the proposal is visible only
              inside the one you pick.
            </p>
          </div>
        ) : null}

        <ContractParameters
          newProposal={newProposal}
          setNewProposal={setNewProposal}
        />

        <Separator />

        <DealNotes
          newProposal={newProposal}
          setNewProposal={setNewProposal}
          termSuggestions={termSuggestions}
          onGenerateTermsFromNotes={handleGenerateTermsFromNotes}
        />

        <Separator />

        <ProductsSection
          newProposal={newProposal}
          fileUploadProgress={fileUploadProgress}
          onUsageImport={handleUsageImport}
          onPricingImport={handlePricingImport}
          removeProductFromProposal={removeProductFromProposal}
        />

        <Separator />

        <ContractTerms
          newProposal={newProposal}
          addTerm={addTerm}
          removeTerm={removeTerm}
          updateTerm={updateTerm}
          estimate={termEstimate}
        />

        {score && <DealScoreView score={score} />}

        {embedded ? (
          <div className="flex flex-wrap items-center justify-end gap-3">
            <p className="text-xs text-muted-foreground">
              <strong>Analyze deal</strong> below saves and scores in one step
              — or save your progress now.
            </p>
            <ReadOnlyGuard title="Read-only access can't save proposals">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={createMutation.isPending || updateMutation.isPending}
                onClick={async () => {
                  const created = await persist()
                  if (!created) return
                  onAutoAttach?.(created)
                  toast.success(
                    created.name
                      ? `Proposal "${created.name}" saved`
                      : "Proposal saved",
                  )
                }}
              >
                <Save className="mr-1.5 h-4 w-4" />
                Save proposal
              </Button>
            </ReadOnlyGuard>
          </div>
        ) : (
          <ProposalActions
            editingProposalId={editingProposalId}
            isPending={createMutation.isPending || updateMutation.isPending}
            onCancel={handleResetAndClose}
            onSubmit={submitProposal}
          />
        )}
      </div>
    </div>
  )
})
