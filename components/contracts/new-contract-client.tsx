"use client"

import { useState, useCallback, useMemo, useRef } from "react"
import { useWatch } from "react-hook-form"
import { useRouter } from "next/navigation"
import { newRowKey } from "@/hooks/use-row-keys"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { ArrowLeft, Loader2, Save } from "lucide-react"
import { useContractForm } from "@/hooks/use-contract-form"
import { useCreateContract } from "@/hooks/use-contracts"
import { createContractDocumentSafe } from "@/lib/actions/contracts/document-attach"
import { importContractPricingSafe, type ContractPricingItem } from "@/lib/actions/pricing-files"
import { parsePricingFile, buildPricingItems } from "@/lib/utils/parse-pricing-file"
import { createCategory, getCategories, getMappedCategoryUniverse } from "@/lib/actions/categories"
import { computePricingVsCOG } from "@/lib/actions/cog-records"
import { deriveContractTotalFromCOG } from "@/lib/actions/contracts/derive-from-cog"
import { useAutoFillWhenPristine } from "@/hooks/use-auto-fill-when-pristine"
import { queryKeys } from "@/lib/query-keys"
import { createVendor } from "@/lib/actions/vendors"
import type {
  TermFormValues,
  TierInput,
} from "@/lib/validators/contract-terms"
import { normalizeAIRebateValue, toDisplayRebateValue } from "@/lib/contracts/rebate-value-normalize"
import { computeContractYears } from "@/lib/contracts/term-years"
import { selectScopeableCategories } from "@/lib/contracts/scopeable-categories"
import { applyCategoryRemap } from "@/lib/categories/apply-category-remap"
import { PricingColumnMapper } from "@/components/contracts/pricing-column-mapper"
import { PricingCategoryRemapDialog } from "@/components/pricing/pricing-category-remap-dialog"
import { ContractFormBasicInfo } from "@/components/contracts/contract-form"
import { ContractTermsEntry } from "@/components/contracts/contract-terms-entry"
import { ContractFormReview } from "@/components/contracts/contract-form-review"
import { AIExtractDialog } from "@/components/contracts/ai-extract-dialog"
import { EntryModeTabs } from "@/components/vendor/contracts/submission"
import {
  CapitalLineItemsEditor,
  buildSeededCapitalLineItem,
  resolveSeededFinancedTotal,
  type CapitalLineItemDraft,
} from "@/components/contracts/capital-line-items-editor"
import { createCapitalLineItemSafe } from "@/lib/actions/contracts/capital-line-items"
import {
  matchOrCreateVendorId,
  deriveRebatePayPeriod,
} from "@/components/contracts/new-contract-helpers"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { toast } from "sonner"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import { roundToCents } from "@/lib/money/round"

interface NewContractClientProps {
  vendors: { id: string; name: string; displayName: string | null }[]
  categories: { id: string; name: string }[]
  mappedCategories?: string[]
}

export function NewContractClient({
  vendors,
  categories,
  mappedCategories = [],
}: NewContractClientProps) {
  const router = useRouter()
  const queryClient = useQueryClient()

  const { data: dynamicCategories } = useQuery({
    queryKey: queryKeys.categories.all,
    queryFn: () => getCategories(),
    initialData: categories,
  })
  const liveCategories = useMemo(
    () => dynamicCategories ?? categories,
    [dynamicCategories, categories],
  )
  const { data: liveMappedCategories } = useQuery({
    queryKey: queryKeys.categories.mappedUniverse,
    queryFn: () => getMappedCategoryUniverse(),
    initialData: mappedCategories,
  })

  const [entryMode, setEntryMode] = useState<"ai" | "pdf" | "manual">("pdf")
  const [aiExtractOpen, setAiExtractOpen] = useState(false)
  const [droppedFile, setDroppedFile] = useState<File | null>(null)
  const [contractFile, setContractFile] = useState<File | null>(null)
  const [extractionComplete, setExtractionComplete] = useState(false)
  const [pricingItems, setPricingItems] = useState<ContractPricingItem[]>([])
  const [pricingFileName, setPricingFileName] = useState<string | null>(null)
  const [pricingCategories, setPricingCategories] = useState<string[]>([])
  const [pricingMapperOpen, setPricingMapperOpen] = useState(false)
  const [pricingRawHeaders, setPricingRawHeaders] = useState<string[]>([])
  const [pricingRawRows, setPricingRawRows] = useState<Record<string, string>[]>([])
  const [pricingAutoMapping, setPricingAutoMapping] = useState<Record<string, string>>({})
  const [pricingFileRef, setPricingFileRef] = useState<File | null>(null)
  const [pricingRemapOpen, setPricingRemapOpen] = useState(false)
  const [pricingCategoryRemap, setPricingCategoryRemap] = useState<
    Record<string, string> | undefined
  >(undefined)
  const [pendingPricingItems, setPendingPricingItems] = useState<
    ContractPricingItem[]
  >([])
  const [pendingPricingFileName, setPendingPricingFileName] = useState<
    string | null
  >(null)
  const [pendingPricingCategories, setPendingPricingCategories] = useState<
    string[]
  >([])
  const [contractS3Key, setContractS3Key] = useState<string | null>(null)
  const [contractFileName, setContractFileName] = useState<string | null>(null)
  const [additionalDocs, setAdditionalDocs] = useState<
    { _uid: string; file: File; type: string; name: string }[]
  >([])
  const {
    form,
    terms,
    setTerms,
  } = useContractForm()
  const createMutation = useCreateContract()
  const [finalizing, setFinalizing] = useState(false)
  const [pricingPercent, setPricingPercent] = useState<number | null>(null)
  const [aiTermCount, setAiTermCount] = useState<number | null>(null)

  const [capitalItems, setCapitalItems] = useState<CapitalLineItemDraft[]>([])

  const watchedContractType = useWatch({
    control: form.control,
    name: "contractType",
  })
  const watchedCategoryIds = useWatch({
    control: form.control,
    name: "categoryIds",
  })
  const [prevContractType, setPrevContractType] = useState(watchedContractType)
  if (prevContractType !== watchedContractType) {
    setPrevContractType(watchedContractType)
    if (
      (watchedContractType === "tie_in" || watchedContractType === "capital") &&
      capitalItems.length === 0
    ) {
      setCapitalItems([
        buildSeededCapitalLineItem({
          financedTotal: resolveSeededFinancedTotal({
            totalValue: form.getValues("totalValue"),
            fallback: form.getValues("annualValue"),
          }),
          contractName: form.getValues("name"),
          description: form.getValues("description"),
        }),
      ])
    }
  }

  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `new-contract-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  )

  const watchedVendorId = useWatch({ control: form.control, name: "vendorId" })
  const watchedEffective = useWatch({
    control: form.control,
    name: "effectiveDate",
  })
  const watchedExpiration = useWatch({
    control: form.control,
    name: "expirationDate",
  })
  useAutoFillWhenPristine(
    form,
    async () => {
      if (!watchedVendorId) return {}
      const r = await deriveContractTotalFromCOG(watchedVendorId, {
        effectiveDate: watchedEffective || null,
        expirationDate: watchedExpiration || null,
      })
      return { totalValue: r.totalValue, annualValue: r.annualValue }
    },
    [watchedVendorId, watchedEffective, watchedExpiration],
  )

  const handlePricingUpload = useCallback(async (file: File) => {
    let parsed
    try {
      parsed = await parsePricingFile(file)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to read the pricing file. Please check the format.",
      )
      return
    }

    if (parsed.needsManualMapping) {
      setPricingRawHeaders(parsed.rawHeaders)
      setPricingRawRows(parsed.rawRows)
      setPricingAutoMapping(parsed.autoMapping)
      setPricingFileRef(file)
      setPricingMapperOpen(true)
      return
    }

    if (parsed.items.length === 0) {
      toast.error("No valid pricing items found. Check your file has columns like vendor_item_no and contract_price.")
      return
    }

    await stageItemsWithRemapStep(parsed.items, file.name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, liveCategories, queryClient])

  async function stageItemsWithRemapStep(
    items: ContractPricingItem[],
    fileName: string,
  ) {
    const categories = Array.from(
      new Set(
        items
          .map((i) => i.category?.trim())
          .filter((c): c is string => !!c),
      ),
    )
    if (categories.length === 0) {
      setPricingCategoryRemap(undefined)
      await finalizePricingImport(items, fileName)
      return
    }
    setPendingPricingItems(items)
    setPendingPricingCategories(categories)
    setPendingPricingFileName(fileName)
    setPricingRemapOpen(true)
  }

  async function handlePricingRemapApply(remap: Record<string, string>) {
    setPricingRemapOpen(false)
    setPricingCategoryRemap(Object.keys(remap).length > 0 ? remap : undefined)
    await finalizePricingImport(
      pendingPricingItems,
      pendingPricingFileName ?? "pricing-file",
      remap,
    )
    setPendingPricingItems([])
    setPendingPricingCategories([])
    setPendingPricingFileName(null)
  }

  async function finalizePricingImport(
    items: ContractPricingItem[],
    fileName: string,
    remap: Record<string, string> = {},
  ) {
    const cats = Array.from(
      new Set(
        items
          .map((i) => applyCategoryRemap(i.category, remap))
          .filter((c): c is string => !!c),
      ),
    )
    setPricingCategories(cats)

    const existingNames = new Set(liveCategories.map((c) => c.name.toLowerCase()))
    let createdCount = 0
    for (const cat of cats) {
      if (!existingNames.has(cat.toLowerCase())) {
        try {
          await createCategory({ name: cat })
          createdCount++
        } catch {
        }
      }
    }
    if (createdCount > 0) {
      await queryClient.invalidateQueries({ queryKey: queryKeys.categories.all })
    }
    await queryClient.invalidateQueries({
      queryKey: queryKeys.categories.mappedUniverse,
    })

    if (cats.length > 0) {
      const refreshedCats = queryClient.getQueryData<{ id: string; name: string }[]>(queryKeys.categories.all)
      const catList = refreshedCats ?? liveCategories
      const matchedIds = cats
        .map((cat) => catList.find((c) => c.name.toLowerCase() === cat.toLowerCase())?.id)
        .filter((id): id is string => !!id)
      if (matchedIds.length > 0) {
        const existing = form.getValues("categoryIds") ?? []
        const merged = Array.from(new Set([...existing, ...matchedIds]))
        form.setValue("categoryIds", merged)
        form.setValue("productCategoryId", merged[0])
      }
    }

    const vendorId = form.getValues("vendorId")
    if (vendorId && (!form.getValues("totalValue") || form.getValues("totalValue") === 0)) {
      try {
        const cogTotal = await computePricingVsCOG(vendorId, items)
        if (cogTotal > 0) {
          form.setValue("totalValue", roundToCents(cogTotal))
          const eff = form.getValues("effectiveDate")
          const exp = form.getValues("expirationDate")
          if (eff && exp) {
            const years = computeContractYears(eff, exp)
            form.setValue("annualValue", roundToCents(cogTotal / years))
          }
        }
      } catch {
      }
    }

    setPricingItems(items)
    setPricingFileName(fileName)
    toast.success(`Loaded ${items.length} pricing items from ${fileName}${cats.length > 0 ? ` (${cats.length} categories detected)` : ""}`)
  }

  async function handleMappingApply(mapping: Record<string, string>) {
    setPricingMapperOpen(false)

    const dataRows = pricingRawRows.map((row) =>
      pricingRawHeaders.map((h) => row[h] ?? "")
    )

    const items = buildPricingItems(dataRows, pricingRawHeaders, mapping)

    if (items.length === 0) {
      toast.error("No valid pricing items found with the selected mapping.")
      return
    }

    await stageItemsWithRemapStep(items, pricingFileRef?.name ?? "pricing-file")
  }

  async function handleAIExtract(data: ExtractedContractData, s3Key?: string, fileName?: string, aiPricingItems?: ContractPricingItem[], aiPricingCategories?: string[]) {
    if (s3Key) setContractS3Key(s3Key)
    if (fileName) setContractFileName(fileName)
    setExtractionComplete(true)

    form.setValue("name", data.contractName)
    if (data.contractNumber) form.setValue("contractNumber", data.contractNumber)
    form.setValue("contractType", data.contractType)
    form.setValue("effectiveDate", data.effectiveDate ?? "")
    form.setValue("expirationDate", data.expirationDate ?? "")
    const payPeriod = deriveRebatePayPeriod(data.rebatePayPeriod, data.terms)
    if (payPeriod) {
      form.setValue("performancePeriod", payPeriod)
      form.setValue("rebatePayPeriod", payPeriod)
    }
    if (data.totalValue) {
      form.setValue("totalValue", data.totalValue)
      const years = computeContractYears(data.effectiveDate, data.expirationDate)
      form.setValue("annualValue", roundToCents(data.totalValue / years))
    }
    if (data.description) form.setValue("description", data.description)

    if (data.contractType === "tie_in" || data.contractType === "capital") {
      setCapitalItems([
        buildSeededCapitalLineItem({
          financedTotal: resolveSeededFinancedTotal({
            capitalCost: data.capitalCost,
            totalValue: data.totalValue,
            fallback: form.getValues("annualValue"),
          }),
          description: data.description,
          contractName: data.contractName,
          downPayment: data.downPayment,
          interestRatePercent: data.interestRatePercent,
          termMonths: data.termMonths,
          paymentCadence: data.paymentCadence,
        }),
      ])
    }

    const matchedId = matchOrCreateVendorId(data.vendorName ?? "", vendors)
    if (matchedId) {
      form.setValue("vendorId", matchedId)
    } else if (data.vendorName?.trim()) {
      try {
        const newVendor = await createVendor({
          name: data.vendorName,
          displayName: data.vendorName,
          tier: "standard",
        })
        form.setValue("vendorId", newVendor.id)
        toast.success(`Vendor "${data.vendorName}" added to vendor list`)
        router.refresh()
      } catch {
        toast.warning(`Could not auto-create vendor "${data.vendorName}" — please pick one`)
      }
    }

    const mapTermType = (t: string): TermFormValues["termType"] => {
      const typeMap: Record<string, TermFormValues["termType"]> = {
        spend_rebate: "spend_rebate",
        volume_rebate: "volume_rebate",
        price_reduction: "price_reduction",
        market_share: "market_share",
        market_share_price_reduction: "market_share_price_reduction",
        capitated_price_reduction: "capitated_price_reduction",
        capitated_pricing_rebate: "capitated_pricing_rebate",
        growth_rebate: "spend_rebate",
        compliance_rebate: "compliance_rebate",
        fixed_fee: "fixed_fee",
        locked_pricing: "locked_pricing",
        rebate_per_use: "rebate_per_use",
        po_rebate: "po_rebate",
        carve_out: "carve_out",
        payment_rebate: "payment_rebate",
      }
      const normalized = t.toLowerCase().replace(/[\s-]/g, "_")
      return typeMap[normalized] ?? "spend_rebate"
    }

    const mapBaselineType = (t: string): TermFormValues["baselineType"] => {
      if (t.toLowerCase().includes("volume") || t.toLowerCase().includes("unit")) return "volume_based"
      if (t.toLowerCase().includes("growth")) return "growth_based"
      return "spend_based"
    }

    const extractedTerms = data.terms ?? []
    setAiTermCount(extractedTerms.length)
    if (extractedTerms.length > 0) {
      setTerms(
        extractedTerms.map((t) => {
          const termType = mapTermType(t.termType)
          const baselineType = mapBaselineType(t.termType)
          const sortedTiers = [...(t.tiers ?? [])].sort(
            (a, b) => (a.tierNumber ?? 0) - (b.tierNumber ?? 0),
          )
          const PER_OCCURRENCE_TYPES = new Set([
            "volume_rebate",
            "rebate_per_use",
            "capitated_pricing_rebate",
          ])
          const FLAT_PERIOD_TYPES = new Set([
            "market_share",
            "compliance_rebate",
            "fixed_fee",
            "payment_rebate",
            "po_rebate",
          ])
          const tierRebateType: TierInput["rebateType"] =
            PER_OCCURRENCE_TYPES.has(termType)
              ? "per_procedure_rebate"
              : FLAT_PERIOD_TYPES.has(termType)
                ? "fixed_rebate"
                : "percent_of_spend"
          const normalizedTiers = sortedTiers.map((tier, idx) => {
            const next = sortedTiers[idx + 1]
            const derivedSpendMax =
              next?.spendMin != null ? next.spendMin - 1 : undefined
            return {
              tierNumber: tier.tierNumber,
              spendMin: tier.spendMin ?? 0,
              spendMax: derivedSpendMax,
              rebateType: tierRebateType,
              rebateValue: normalizeAIRebateValue(
                tierRebateType,
                tier.rebateValue,
              ),
            }
          })
          const displayRebates = normalizedTiers.map((tr) =>
            toDisplayRebateValue(tr.rebateType, tr.rebateValue),
          )
          const minRebate = displayRebates.length > 0 ? Math.min(...displayRebates) : 0
          const maxRebate = displayRebates.length > 0 ? Math.max(...displayRebates) : 0
          const smartName = t.termName || (
            minRebate !== maxRebate
              ? `${termType.replace(/_/g, " ")} (${minRebate}%-${maxRebate}%)`
              : `${termType.replace(/_/g, " ")} (${maxRebate}%)`
          )
          return {
            termName: smartName,
            termType,
            baselineType,
            evaluationPeriod: "annual" as const,
            paymentTiming: "quarterly" as const,
            appliesTo: "all_products" as const,
            rebateMethod: "cumulative" as const,
            effectiveStart: data.effectiveDate ?? "",
            effectiveEnd: data.expirationDate ?? "",
            tiers: normalizedTiers,
          }
        })
      )
    }

    if (aiPricingItems && aiPricingItems.length > 0) {
      await stageItemsWithRemapStep(aiPricingItems, "pricing-file")
      if (aiPricingCategories) setPricingCategories(aiPricingCategories)
      toast.success(`Contract data extracted with ${aiPricingItems.length} pricing items`)
    } else {
      toast.success("Contract data extracted — review the form below and submit")
    }
  }

  async function handleSubmit() {
    if (createMutation.isPending || finalizing) return

    const isValid = await form.trigger()
    if (!isValid) {
      toast.error("Please fix the form errors")
      return
    }

    if (
      (form.getValues("contractType") === "tie_in" ||
        form.getValues("contractType") === "capital") &&
      capitalItems.length === 0
    ) {
      toast.error(
        "Add at least one Capital / Leased Item before saving a tie-in or capital contract.",
      )
      return
    }

    if (aiTermCount !== null && terms.length < aiTermCount) {
      const missing = aiTermCount - terms.length
      if (
        typeof window !== "undefined" &&
        !window.confirm(
          `You're about to create this contract with ${terms.length} term(s), but the AI extractor found ${aiTermCount}. ${missing} term${missing === 1 ? " was" : "s were"} removed during review. Continue?`,
        )
      ) {
        return
      }
    }

    form.setValue("status", "active")

    const values = form.getValues()
    const contract = await createMutation.mutateAsync({
      ...values,
      idempotencyKey: idempotencyKeyRef.current,
      terms,
    })

    setFinalizing(true)
    try {
      await runPostCreateSideEffects(contract.id)
    } finally {
      setFinalizing(false)
    }

    router.push(`/dashboard/contracts/${contract.id}`)
  }

  async function runPostCreateSideEffects(contractId: string) {
    for (const it of capitalItems) {
      const res = await createCapitalLineItemSafe(contractId, {
        description: it.description,
        itemNumber: it.itemNumber || null,
        serialNumber: it.serialNumber || null,
        contractTotal: it.contractTotal,
        initialSales: it.initialSales,
        interestRate: Math.min(1, Math.max(0, it.interestRatePercent / 100)),
        termMonths: it.termMonths,
        paymentType: it.paymentType,
        paymentCadence: it.paymentCadence,
      })
      if (!res.ok) {
        toast.error(`Contract saved, but a capital line item failed to persist: ${res.error}`)
      }
    }
    if (pricingItems.length > 0) {
      const PRICING_CHUNK_SIZE = 2000
      const total = pricingItems.length
      const chunkCount = Math.ceil(total / PRICING_CHUNK_SIZE)
      setPricingPercent(0)
      let pricingFailed = false
      for (let index = 0; index < chunkCount && !pricingFailed; index++) {
        const isFirst = index === 0
        const isLast = index === chunkCount - 1
        const chunk = pricingItems.slice(
          index * PRICING_CHUNK_SIZE,
          index * PRICING_CHUNK_SIZE + PRICING_CHUNK_SIZE,
        )
        const res = await importContractPricingSafe({
          contractId,
          items: chunk,
          categoryRemap: pricingCategoryRemap,
          mode: isFirst ? "replace" : "append",
          skipPostProcessing: !isLast,
        })
        if (!res.ok) {
          pricingFailed = true
          toast.error(
            `Contract saved, but pricing import failed after ${(
              index * PRICING_CHUNK_SIZE
            ).toLocaleString()} of ${total.toLocaleString()} rows: ${res.error}`,
          )
          break
        }
        if (isLast) warnRecomputeFailures("Pricing import", res.data)
        const done = Math.min(total, (index + 1) * PRICING_CHUNK_SIZE)
        setPricingPercent(Math.round((done / total) * 100))
      }
      setPricingPercent(null)
    }
    if (contractS3Key) {
      const res = await createContractDocumentSafe({
        contractId,
        name: contractFileName ?? "Contract PDF",
        type: "main",
        url: contractS3Key,
      })
      if (!res.ok) {
        toast.error(`Contract saved, but PDF attachment failed: ${res.error}`)
      }
    }
    for (const doc of additionalDocs) {
      const res = await createContractDocumentSafe({
        contractId,
        name: doc.name,
        type: doc.type,
      })
      if (!res.ok) {
        toast.error(`Contract saved, but attachment "${doc.name}" failed: ${res.error}`)
      }
    }
  }

  async function handleSaveAsDraft() {
    if (createMutation.isPending || finalizing) return

    form.setValue("status", "draft")

    const values = form.getValues()
    if (!values.name) {
      toast.error("Please enter a contract name")
      return
    }

    const contract = await createMutation.mutateAsync({
      ...values,
      idempotencyKey: idempotencyKeyRef.current,
      terms,
    })

    setFinalizing(true)
    try {
      await runPostCreateSideEffects(contract.id)
    } finally {
      setFinalizing(false)
    }

    router.push(`/dashboard/contracts/${contract.id}`)
  }

  return (
    <>
      <div className="flex flex-col gap-6 pb-28">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/dashboard/contracts">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-balance">New Contract</h1>
            <p className="text-sm text-muted-foreground">
              Upload a PDF for AI extraction, or fill the form manually.
            </p>
          </div>
        </div>

        <AIExtractDialog
          open={aiExtractOpen}
          onOpenChange={(o) => {
            setAiExtractOpen(o)
            if (!o) setDroppedFile(null)
          }}
          onExtracted={handleAIExtract}
          initialFile={droppedFile}
        />

        <PricingColumnMapper
          open={pricingMapperOpen}
          onOpenChange={setPricingMapperOpen}
          headers={pricingRawHeaders}
          sampleRows={pricingRawRows}
          autoMapping={pricingAutoMapping}
          onApply={handleMappingApply}
        />

        <PricingCategoryRemapDialog
          open={pricingRemapOpen}
          onOpenChange={(o) => {
            setPricingRemapOpen(o)
            if (!o) {
              setPendingPricingItems([])
              setPendingPricingCategories([])
              setPendingPricingFileName(null)
            }
          }}
          detectedCategories={pendingPricingCategories}
          onApply={handlePricingRemapApply}
        />

        <EntryModeTabs
          entryMode={entryMode}
          onEntryModeChange={setEntryMode}
          contractFile={contractFile}
          extractionComplete={extractionComplete}
          onPDFUpload={(file) => {
            setContractFile(file)
            setExtractionComplete(false)
            setDroppedFile(file)
            setAiExtractOpen(true)
          }}
          onClearPDF={() => {
            setContractFile(null)
            setExtractionComplete(false)
            setDroppedFile(null)
            setContractFileName(null)
            setContractS3Key(null)
          }}
          onAIExtracted={(data, s3Key, fileName) =>
            void handleAIExtract(data, s3Key, fileName)
          }
          additionalDocs={additionalDocs}
          onAddDoc={(file, type) =>
            setAdditionalDocs((prev) => [...prev, { _uid: newRowKey("doc"), file, type, name: file.name }])
          }
          onRemoveDoc={(i) =>
            setAdditionalDocs((prev) => prev.filter((_, idx) => idx !== i))
          }
          onChangeDocType={(i, type) =>
            setAdditionalDocs((prev) =>
              prev.map((d, idx) => (idx === i ? { ...d, type } : d)),
            )
          }
          pricingFileName={pricingFileName}
          pricingItemCount={pricingItems.length}
          onPricingUpload={(file) => void handlePricingUpload(file)}
          onClearPricing={() => {
            setPricingItems([])
            setPricingFileName(null)
          }}
        />

        <ContractFormBasicInfo
          form={form}
          vendors={vendors}
          categories={liveCategories}
          onCreateCategory={async (name) => {
            const created = await createCategory({ name })
            await queryClient.invalidateQueries({ queryKey: queryKeys.categories.all })
            toast.success(`Created category "${created.name}"`)
            return { id: created.id, name: created.name }
          }}
        />

        {(watchedContractType === "tie_in" ||
          watchedContractType === "capital") && (
          <CapitalLineItemsEditor
            items={capitalItems}
            onChange={setCapitalItems}
          />
        )}

        {watchedContractType !== "pricing_only" && (
          <Card>
            <CardHeader>
              <CardTitle>Contract Terms</CardTitle>
              <CardDescription>
                Define rebate tiers, pricing terms, market share
                commitments, carve-outs, and other contract conditions
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ContractTermsEntry
                terms={terms}
                onChange={setTerms}
                contractType={watchedContractType}
                availableItems={pricingItems.map((p) => ({
                  vendorItemNo: p.vendorItemNo,
                  description: p.description ?? null,
                }))}
                availableCategories={selectScopeableCategories(
                  liveCategories,
                  [...liveMappedCategories, ...pricingCategories],
                  watchedCategoryIds ?? [],
                )}
              />
            </CardContent>
          </Card>
        )}

        <ContractFormReview
          values={form.getValues()}
          terms={terms}
          vendors={vendors}
          categories={liveCategories}
        />

      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="mx-auto flex max-w-7xl items-center justify-end gap-2 px-4 py-3 sm:px-6 lg:px-8">
          <Button variant="ghost" asChild>
            <Link href="/dashboard/contracts">Cancel</Link>
          </Button>
          <Button
            variant="outline"
            onClick={handleSaveAsDraft}
            disabled={createMutation.isPending || finalizing}
          >
            Save as Draft
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={createMutation.isPending || finalizing}
            className="relative min-w-40"
          >
            <span
              className={
                createMutation.isPending || finalizing
                  ? "invisible"
                  : "inline-flex items-center gap-2"
              }
              aria-hidden={createMutation.isPending || finalizing || undefined}
            >
              <Save className="h-4 w-4" />
              Create Contract
            </span>
            {createMutation.isPending || finalizing ? (
              <span className="absolute inset-0 inline-flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                {finalizing
                  ? pricingPercent !== null
                    ? `Importing pricing… ${pricingPercent}%`
                    : "Importing pricing…"
                  : "Creating..."}
              </span>
            ) : null}
          </Button>
        </div>
      </div>
    </>
  )
}
