"use client"

// read-only-guard-skip: rendered only by the contract edit page, which redirects read-only users (redirectUnlessCanMutate)

import { clientErrorMessage } from "@/lib/action-result"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Loader2, Save, X } from "lucide-react"
import { useContract, useUpdateContract } from "@/hooks/use-contracts"
import { useContractForm } from "@/hooks/use-contract-form"
import { upsertContractTiers, createContractTerm, deleteContractTerm, updateContractTerm } from "@/lib/actions/contract-terms"
import { recomputeAccrualForContract } from "@/lib/actions/contracts/recompute-accrual"
import { createCategory, getCategories, getMappedCategoryUniverse } from "@/lib/actions/categories"
import { getContractPricing } from "@/lib/actions/pricing-files"
import { deriveContractTotalFromCOG } from "@/lib/actions/contracts/derive-from-cog"
import { useAutoFillWhenPristine } from "@/hooks/use-auto-fill-when-pristine"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { invalidateContractLedgerQueries } from "@/hooks/contract-ledger-invalidation"
import { ContractFormBasicInfo } from "@/components/contracts/contract-form"
import { ContractTermsEntry } from "@/components/contracts/contract-terms-entry"
import {
  CapitalLineItemsEditor,
  capitalDraftsScheduleProblem,
  capitalScheduleSaveBlockedMessage,
  customScheduleRowsToSave,
  type CapitalLineItemDraft,
} from "@/components/contracts/capital-line-items-editor"
import {
  getCapitalLineItems,
  getCustomCapitalSchedule,
  saveContractCapitalItems,
} from "@/lib/actions/contracts/capital-line-items"
import { shouldDeriveTotalsOnEdit } from "@/lib/contracts/edit-auto-fill"
import {
  CAPITAL_ITEMS_LOAD_FAILED_MESSAGE,
  capitalLoadSaveBlock,
  type CapitalItemsLoadState,
} from "@/lib/contracts/capital-items-load"
import { missingCategoryScopeTerms } from "@/lib/contracts/term-scope-check"
import {
  termsOutsideContractWindow,
  termsOutsideContractWindowWarning,
} from "@/lib/contracts/terms-page-save"
import { normalizeCadence } from "@/lib/contracts/capital-line-items"
import { selectScopeableCategories } from "@/lib/contracts/scopeable-categories"
import { linkedCategoryOption } from "@/lib/categories/linked-category-option"
import { ContractDocumentsList } from "@/components/contracts/contract-documents-list"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "sonner"
import { useWatch } from "react-hook-form"
import type { CreateContractInput } from "@/lib/validators/contracts"
import type { TermFormValues } from "@/lib/validators/contract-terms"
import { contractUpdatePayload } from "@/lib/contracts/contract-update-payload"

interface EditContractClientProps {
  contractId: string
  vendors: { id: string; name: string; displayName: string | null }[]
  categories: { id: string; name: string }[]
  mappedCategories?: string[]
}

const TERM_WRITE_DEFERRED = { skipRecompute: true } as const

class CapitalSaveError extends Error {}


function editSaveFailureMessage(err: unknown): string {
  if (err instanceof CapitalSaveError) {
    return `The contract details were saved, but the capital items were not: ${clientErrorMessage(err, "Failed to save capital items")}`
  }
  return `Save failed: ${clientErrorMessage(err, "Failed to save contract changes")}`
}

type LoadedContract = NonNullable<ReturnType<typeof useContract>["data"]>

function contractToFormValues(
  contract: LoadedContract,
): Partial<CreateContractInput> {
  return {
    name: contract.name,
    contractNumber: contract.contractNumber ?? "",
    vendorId: contract.vendorId,
    facilityId: contract.facilityId ?? undefined,
    productCategoryId: contract.productCategoryId ?? undefined,
    contractType: contract.contractType,
    status: contract.status,
    effectiveDate: new Date(contract.effectiveDate).toISOString().split("T")[0],
    expirationDate: new Date(contract.expirationDate).toISOString().split("T")[0],
    autoRenewal: contract.autoRenewal,
    terminationNoticeDays: contract.terminationNoticeDays,
    totalValue: Number(contract.totalValue),
    annualValue: Number(contract.annualValue),
    description: contract.description ?? "",
    notes: contract.notes ?? "",
    gpoAffiliation: contract.gpoAffiliation ?? "",
    performancePeriod: contract.performancePeriod,
    rebatePayPeriod: contract.rebatePayPeriod,
    isMultiFacility: contract.isMultiFacility,
    facilityIds: contract.contractFacilities.map((cf) => cf.facilityId),
    categoryIds: contract.contractCategories?.map((cc: { productCategoryId: string }) => cc.productCategoryId) ?? (contract.productCategoryId ? [contract.productCategoryId] : []),
    complianceRate:
      contract.complianceRate != null
        ? Number(contract.complianceRate)
        : null,
    currentMarketShare:
      contract.currentMarketShare != null
        ? Number(contract.currentMarketShare)
        : null,
    marketShareCommitment:
      contract.marketShareCommitment != null
        ? Number(contract.marketShareCommitment)
        : null,
    isGrouped: undefined,
    additionalFacilityIds: undefined,
    tieInCapitalContractId: contract.tieInCapitalContractId ?? null,
  }
}

function contractToTerms(contract: LoadedContract): TermFormValues[] {
  return contract.terms.map((t) => ({
      id: t.id,
      termName: t.termName,
      termType: t.termType,
      baselineType: t.baselineType,
      evaluationPeriod: t.evaluationPeriod,
      paymentTiming: t.paymentTiming,
      appliesTo: t.appliesTo,
      volumeType: t.volumeType ?? undefined,
      rebateMethod: t.rebateMethod ?? "cumulative",
      effectiveStart: new Date(t.effectiveStart).toISOString().split("T")[0],
      effectiveEnd: new Date(t.effectiveEnd).toISOString().split("T")[0],
      spendBaseline: t.spendBaseline ? Number(t.spendBaseline) : undefined,
      volumeBaseline: t.volumeBaseline ?? undefined,
      growthOnly: t.growthOnly ?? false,
      growthBaselinePercent: t.growthBaselinePercent ? Number(t.growthBaselinePercent) : undefined,
      desiredMarketShare: t.desiredMarketShare ? Number(t.desiredMarketShare) : undefined,
      scopedCategoryIds: t.categories ?? [],
      cptCodes: t.cptCodes ?? [],
      referenceNumbers: t.referenceNumbers ?? [],
      minimumPurchaseCommitment:
        t.minimumPurchaseCommitment != null
          ? Number(t.minimumPurchaseCommitment)
          : undefined,
      tiers: t.tiers.map((tier) => ({
        id: tier.id,
        tierNumber: tier.tierNumber,
        spendMin: Number(tier.spendMin),
        spendMax: tier.spendMax ? Number(tier.spendMax) : undefined,
        volumeMin: tier.volumeMin ?? undefined,
        volumeMax: tier.volumeMax ?? undefined,
        marketShareMin: tier.marketShareMin ? Number(tier.marketShareMin) : undefined,
        marketShareMax: tier.marketShareMax ? Number(tier.marketShareMax) : undefined,
        rebateType: tier.rebateType,
        rebateValue: Number(tier.rebateValue),
      })),
    }))
}

export function EditContractClient(props: EditContractClientProps) {
  const { data: contract, isLoading } = useContract(props.contractId)

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-[400px] w-full" />
      </div>
    )
  }

  if (!contract) return null

  return <EditContractForm key={contract.id} {...props} contract={contract} />
}

function EditContractForm({
  contractId,
  vendors,
  categories,
  mappedCategories = [],
  contract,
}: EditContractClientProps & { contract: LoadedContract }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const updateMutation = useUpdateContract()
  const contractKey = contract.id
  const { data: liveCategories } = useQuery({
    queryKey: queryKeys.categories.all,
    queryFn: () => getCategories(),
    initialData: categories,
  })
  const pickerCategories = useMemo(() => {
    const base = liveCategories ?? categories
    const seen = new Set(base.map((c) => c.id))
    const linked = [
      contract.productCategory,
      ...(contract.contractCategories ?? []).map((cc) => cc.productCategory),
    ].filter((c): c is NonNullable<typeof c> => !!c && !seen.has(c.id))
    const extra = Array.from(new Map(linked.map((c) => [c.id, c] as const)).values())
    return [...base, ...extra.map(linkedCategoryOption)]
  }, [liveCategories, categories, contract.productCategory, contract.contractCategories])
  const { data: liveMappedCategories } = useQuery({
    queryKey: queryKeys.categories.mappedUniverse,
    queryFn: () => getMappedCategoryUniverse(),
    initialData: mappedCategories,
  })

  const { data: pricingItems } = useQuery({
    queryKey: queryKeys.contracts.pricing(contractId),
    queryFn: () => getContractPricing(contractId),
    enabled: !!contractId,
  })
  const availableItems = (pricingItems ?? []).map((p) => ({
    vendorItemNo: p.vendorItemNo,
    description: p.description ?? null,
  }))

  const priceFileCategories = useMemo(
    () => [
      ...new Set(
        (pricingItems ?? [])
          .map((p) => p.category)
          .filter((c): c is string => !!c && c.trim().length > 0),
      ),
    ],
    [pricingItems],
  )

  const [initialFormValues] = useState(() => contractToFormValues(contract))
  const [initialTerms] = useState(() => contractToTerms(contract))
  const { form, terms, setTerms } = useContractForm({
    defaultValues: initialFormValues,
    defaultTerms: initialTerms,
  })

  const [capitalItems, setCapitalItems] = useState<CapitalLineItemDraft[]>([])
  const [capitalLoad, setCapitalLoad] = useState<CapitalItemsLoadState>("loading")
  const [capitalSaveBlocked, setCapitalSaveBlocked] = useState(false)
  const hadCustomScheduleRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      getCapitalLineItems(contractKey),
      getCustomCapitalSchedule(contractKey),
    ]).then(([rows, stored]) => {
      if (cancelled) return
      const storedRows =
        stored.shape === "custom" && rows.length === 1 ? stored.rows : []
      const drafts: CapitalLineItemDraft[] = rows.map((r) => ({
        _uid: crypto.randomUUID(),
        id: r.id,
        description: r.description,
        itemNumber: r.itemNumber ?? "",
        serialNumber: r.serialNumber ?? "",
        contractTotal: Number(r.contractTotal),
        initialSales: Number(r.initialSales ?? 0),
        interestRatePercent:
          r.interestRate != null
            ? Math.round(Number(r.interestRate) * 10000) / 100
            : 0,
        termMonths: r.termMonths ?? 60,
        paymentType: (r.paymentType === "variable" || storedRows.length > 0
          ? "variable"
          : "fixed") as "fixed" | "variable",
        paymentCadence: normalizeCadence(r.paymentCadence),
        ...(storedRows.length > 0 ? { customRows: storedRows } : {}),
      }))
      hadCustomScheduleRef.current = stored.shape === "custom"
      setCapitalItems(drafts)
      setCapitalLoad("loaded")
    }).catch((err: unknown) => {
      if (cancelled) return
      console.error("[edit-contract] capital items load failed", err, { contractId: contractKey })
      setCapitalLoad("failed")
    })
    return () => {
      cancelled = true
    }
  }, [contractKey])

  const watchedVendorId = useWatch({ control: form.control, name: "vendorId" })
  const watchedEffective = useWatch({
    control: form.control,
    name: "effectiveDate",
  })
  const watchedExpiration = useWatch({
    control: form.control,
    name: "expirationDate",
  })
  const watchedContractType = useWatch({
    control: form.control,
    name: "contractType",
  })
  const watchedCategoryIds = useWatch({
    control: form.control,
    name: "categoryIds",
  })
  useAutoFillWhenPristine(
    form,
    async () => {
      if (!watchedVendorId) return {}
      if (
        watchedVendorId === initialFormValues.vendorId &&
        watchedEffective === initialFormValues.effectiveDate &&
        watchedExpiration === initialFormValues.expirationDate
      ) {
        return {}
      }
      if (!shouldDeriveTotalsOnEdit(initialFormValues.totalValue)) return {}
      const r = await deriveContractTotalFromCOG(watchedVendorId, {
        effectiveDate: watchedEffective || null,
        expirationDate: watchedExpiration || null,
      })
      return { totalValue: r.totalValue }
    },
    [watchedVendorId, watchedEffective, watchedExpiration],
    true,
  )

  async function refreshAccrualsAfterSave() {
    try {
      await recomputeAccrualForContract(contractId)
    } catch (err) {
      const message = clientErrorMessage(err, String(err))
      toast.error(`Saved, but the rebate recompute failed: ${message}`)
    }
    await invalidateContractLedgerQueries(queryClient, contractId)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.contracts.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.contractTerms.list(contractId) }),
    ])
  }

  async function handleSave() {
    const isValid = await form.trigger()
    if (!isValid) {
      toast.error("Please fix the form errors")
      return
    }

    const t = form.getValues("contractType")
    const capitalBlock = capitalLoadSaveBlock(t, capitalLoad)
    if (capitalBlock) {
      toast.error(capitalBlock)
      return
    }
    if ((t === "tie_in" || t === "capital") && capitalItems.length === 0) {
      toast.error(
        "Add at least one Capital / Leased Item before saving a tie-in or capital contract.",
      )
      return
    }

    const isCapitalType = t === "tie_in" || t === "capital"
    const capitalProblem = isCapitalType ? capitalDraftsScheduleProblem(capitalItems) : null
    if (capitalProblem) {
      setCapitalSaveBlocked(true)
      return
    }
    setCapitalSaveBlocked(false)

    const contractStart = contract
      ? new Date(contract.effectiveDate).toISOString().split("T")[0]
      : ""
    const contractEnd = contract
      ? new Date(contract.expirationDate).toISOString().split("T")[0]
      : ""
    const seededTerms = terms.map((t) => ({
      ...t,
      effectiveStart: t.effectiveStart || contractStart,
      effectiveEnd: t.effectiveEnd || contractEnd,
      termName:
        t.termName ||
        (t.termType ? `${t.termType.replace(/_/g, " ")} term` : "Rebate term"),
    }))
    const invalidTerm = seededTerms.find(
      (t) => !t.termName || !t.effectiveStart || !t.effectiveEnd,
    )
    if (invalidTerm) {
      toast.error(
        "Each term needs a name and effective/expiration dates — check the Terms tab",
      )
      return
    }

    const missingScope = missingCategoryScopeTerms(seededTerms)
    if (missingScope.length > 0) {
      toast.error(
        `Choose a category for ${missingScope.map((n) => `"${n}"`).join(", ")}, or set the Product Scope to All Products, before saving.`,
      )
      return
    }

    const values = contractUpdatePayload(form.getValues())
    const outsideWarning = termsOutsideContractWindowWarning(
      termsOutsideContractWindow(seededTerms, {
        effectiveDate: values.effectiveDate,
        expirationDate: values.expirationDate,
      }),
    )
    if (outsideWarning) toast.warning(outsideWarning)

    let headerSaved = false
    try {
      await updateMutation.mutateAsync({
        id: contractId,
        data: values,
      })
      headerSaved = true

      if (contract) {
        const existingIds = contract.terms.map((t) => t.id)
        const currentIds = seededTerms
          .filter((t) => t.id)
          .map((t) => t.id as string)

        for (const existingId of existingIds) {
          if (!currentIds.includes(existingId)) {
            await deleteContractTerm(existingId, TERM_WRITE_DEFERRED)
          }
        }

        for (const term of seededTerms) {
          if (term.id) {
            await updateContractTerm(term.id, {
              termName: term.termName,
              termType: term.termType,
              baselineType: term.baselineType,
              evaluationPeriod: term.evaluationPeriod,
              paymentTiming: term.paymentTiming,
              appliesTo: term.appliesTo,
              rebateMethod: term.rebateMethod,
              effectiveStart: term.effectiveStart,
              effectiveEnd: term.effectiveEnd,
              volumeType: term.volumeType,
              spendBaseline: term.spendBaseline,
              volumeBaseline: term.volumeBaseline,
              growthBaselinePercent: term.growthBaselinePercent,
              growthOnly: term.growthOnly,
              desiredMarketShare: term.desiredMarketShare,
              scopedCategoryId: term.scopedCategoryId,
              scopedCategoryIds: term.scopedCategoryIds,
              scopedItemNumbers: term.scopedItemNumbers,
              cptCodes: term.cptCodes,
              referenceNumbers: term.referenceNumbers,
              minimumPurchaseCommitment: term.minimumPurchaseCommitment,
            }, TERM_WRITE_DEFERRED)
            await upsertContractTiers(term.id, term.tiers, TERM_WRITE_DEFERRED)
          } else {
            await createContractTerm(
              {
                ...term,
                contractId,
              },
              TERM_WRITE_DEFERRED,
            )
          }
        }
      }

      const customSchedule = customScheduleRowsToSave(isCapitalType ? capitalItems : [])
      if (isCapitalType && customSchedule.unsupported) {
        toast.warning(
          "Per-period capital amounts are saved only when the contract has one capital item. The stored schedule was left as it was.",
        )
      }
      const capitalResult = !isCapitalType
        ? null
        : await saveContractCapitalItems(
        contractId,
        {
          items: capitalItems.map((it) => ({
            ...(it.id ? { id: it.id } : {}),
            description: it.description,
            itemNumber: it.itemNumber || null,
            serialNumber: it.serialNumber || null,
            contractTotal: it.contractTotal,
            initialSales: it.initialSales,
            interestRate: Math.min(1, Math.max(0, it.interestRatePercent / 100)),
            termMonths: it.termMonths,
            paymentType: it.paymentType,
            paymentCadence: it.paymentCadence,
          })),
          schedule:
            !customSchedule.unsupported &&
            (customSchedule.rows.length > 0 || hadCustomScheduleRef.current)
              ? { rows: customSchedule.rows }
              : null,
        },
        TERM_WRITE_DEFERRED,
      )
      if (capitalResult && !capitalResult.ok) {
        throw new CapitalSaveError(capitalResult.error)
      }

      await refreshAccrualsAfterSave()
      toast.success("Contract updated successfully")
      router.push(`/dashboard/contracts/${contractId}`)
    } catch (err) {
      if (!headerSaved) return
      await refreshAccrualsAfterSave()
      toast.error(editSaveFailureMessage(err))
    }
  }

  const capitalSaveProblem =
    capitalSaveBlocked &&
    (watchedContractType === "tie_in" || watchedContractType === "capital")
      ? capitalDraftsScheduleProblem(capitalItems)
      : null

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link href={`/dashboard/contracts/${contractId}`}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold tracking-tight">Edit Contract</h1>
          <p className="text-muted-foreground">{contract.name}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link href={`/dashboard/contracts/${contractId}`}>
              <X className="mr-2 h-4 w-4" />
              Cancel
            </Link>
          </Button>
          <Button onClick={handleSave} disabled={updateMutation.isPending}>
            {updateMutation.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            {updateMutation.isPending ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </div>
      {capitalSaveProblem && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {capitalScheduleSaveBlockedMessage(capitalSaveProblem)}
        </p>
      )}

      <Tabs defaultValue="basic">
        <TabsList>
          <TabsTrigger value="basic">Contract Details</TabsTrigger>
          <TabsTrigger value="terms">
            Terms & Rebates
            {terms.length > 0 && (
              <Badge variant="secondary" className="ml-2">{terms.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
        </TabsList>

        <TabsContent value="basic" className="mt-6">
          <ContractFormBasicInfo
            form={form}
            contractId={contractId}
            vendors={vendors}
            categories={pickerCategories}
            onCreateCategory={async (name) => {
              const res = await createCategory({ name })
              if (!res.ok) throw new Error(res.error)
              await queryClient.invalidateQueries({ queryKey: queryKeys.categories.all })
              toast.success(
                res.data.existed
                  ? `Using existing category "${res.data.name}"`
                  : `Created category "${res.data.name}"`,
              )
              return { id: res.data.id, name: res.data.name }
            }}
          />
        </TabsContent>

        <TabsContent value="terms" className="mt-6 space-y-6">
          {(watchedContractType === "tie_in" ||
            watchedContractType === "capital") && (
            capitalLoad === "loaded" ? (
              <CapitalLineItemsEditor
                items={capitalItems}
                onChange={setCapitalItems}
                effectiveDate={watchedEffective}
              />
            ) : (
              <p className="rounded-md border p-4 text-sm text-muted-foreground">
                {capitalLoad === "failed" ? CAPITAL_ITEMS_LOAD_FAILED_MESSAGE : "Loading capital items…"}
              </p>
            )
          )}
          <ContractTermsEntry
            terms={terms}
            onChange={setTerms}
            contractType={watchedContractType}
            contractDates={{ effectiveDate: watchedEffective, expirationDate: watchedExpiration }}
            availableItems={availableItems}
            availableCategories={selectScopeableCategories(
              (liveCategories ?? categories) ?? [],
              [...liveMappedCategories, ...priceFileCategories],
              watchedCategoryIds ?? [],
            )}
          />
        </TabsContent>

        <TabsContent value="documents" className="mt-6">
          <ContractDocumentsList documents={contract.documents} contractId={contractId} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
