"use client"

// read-only-guard-skip: rendered only by the new contract page, which redirects read-only users (redirectUnlessCanMutate)

import { clientErrorMessage } from "@/lib/action-result"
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
import {
  importContractPricingSafe,
  type ContractPricingItem,
} from "@/lib/actions/pricing-files"
import { parsePricingFile, buildPricingItems } from "@/lib/utils/parse-pricing-file"
import {
  createCategory,
  getCategories,
  getMappedCategoryUniverse,
  resolveExtractedScopeCategories,
  type CategoryOption,
} from "@/lib/actions/categories"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { listPriceSumHint, sumListPrices } from "@/lib/contracts/list-price-sum"
import { deriveContractTotalFromCOG } from "@/lib/actions/contracts/derive-from-cog"
import { useAutoFillWhenPristine } from "@/hooks/use-auto-fill-when-pristine"
import { queryKeys } from "@/lib/query-keys"
import { createVendor } from "@/lib/actions/vendors"
import type {
  TermFormValues,
  TierInput,
} from "@/lib/validators/contract-terms"
import {
  normalizeAIRebateValueChecked,
  aiTierRebateTypeForTerm,
  subOnePercentRebateMessage,
  rejectedRebateValueMessage,
  toDisplayRebateValue,
} from "@/lib/contracts/rebate-value-normalize"
import {
  buildEquipmentContributionSchedule,
  describeDroppedTerm,
  describeUnknownTypeTerm,
  extractedEvaluationPeriod,
  extractedTermScope,
  prepareExtractedTerms,
} from "@/lib/ai/extracted-terms"
import { findTermScopeWarnings } from "@/lib/ai/cross-field-warnings"
import { missingCategoryScopeTerms } from "@/lib/contracts/term-scope-check"
import {
  termsOutsideContractWindow,
  termsOutsideContractWindowWarning,
} from "@/lib/contracts/terms-page-save"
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
  capitalDraftsScheduleProblem,
  customScheduleRowsToSave,
  reseedUntouchedCapitalItem,
  resolveSeededFinancedTotal,
  type CapitalLineItemDraft,
} from "@/components/contracts/capital-line-items-editor"
import {
  createCapitalLineItemSafe,
  saveCustomCapitalScheduleSafe,
} from "@/lib/actions/contracts/capital-line-items"
import {
  matchOrCreateVendorId,
  deriveRebatePayPeriod,
  extractedContractCategoryIds,
} from "@/components/contracts/new-contract-helpers"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { toast } from "sonner"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import { roundToCents } from "@/lib/money/round"

interface NewContractClientProps {
  vendors: { id: string; name: string; displayName: string | null }[]
  categories: CategoryOption[]
  mappedCategories?: string[]
}

const AI_FILLED = { shouldDirty: true } as const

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
  const [extractionNotes, setExtractionNotes] = useState<string[]>([])
  const [extractedScopes, setExtractedScopes] = useState<
    { termName: string; appliesTo: string | null }[]
  >([])
  const [extractedCategoryNames, setExtractedCategoryNames] = useState<string[]>([])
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
  const watchedTotalValue = useWatch({ control: form.control, name: "totalValue" })
  const [seededCapitalItem, setSeededCapitalItem] = useState<CapitalLineItemDraft | null>(null)
  const [prevContractType, setPrevContractType] = useState(watchedContractType)
  const [prevTotalValue, setPrevTotalValue] = useState(watchedTotalValue)
  if (prevContractType !== watchedContractType) {
    setPrevContractType(watchedContractType)
    if (
      (watchedContractType === "tie_in" || watchedContractType === "capital") &&
      capitalItems.length === 0
    ) {
      const seeded = buildSeededCapitalLineItem({
        financedTotal: resolveSeededFinancedTotal({
          totalValue: form.getValues("totalValue"),
          fallback: form.getValues("annualValue"),
        }),
        contractName: form.getValues("name"),
        description: form.getValues("description"),
      })
      setCapitalItems([seeded])
      setSeededCapitalItem(seeded)
    }
  }
  if (prevTotalValue !== watchedTotalValue) {
    setPrevTotalValue(watchedTotalValue)
    const reseeded = reseedUntouchedCapitalItem(capitalItems, seededCapitalItem, watchedTotalValue)
    if (reseeded) {
      setCapitalItems([reseeded])
      setSeededCapitalItem(reseeded)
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
      return { totalValue: r.totalValue }
    },
    [watchedVendorId, watchedEffective, watchedExpiration],
  )

  const handlePricingUpload = useCallback(async (file: File) => {
    let parsed
    try {
      parsed = await parsePricingFile(file)
    } catch (err) {
      toast.error(
        clientErrorMessage(err, "Failed to read the pricing file. Please check the format."),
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

    await queryClient.invalidateQueries({
      queryKey: queryKeys.categories.mappedUniverse,
    })

    if (cats.length > 0) {
      const ordered = [
        ...liveCategories.filter((c) => !c.isGlobal),
        ...liveCategories.filter((c) => c.isGlobal),
      ]
      const matchedIds = cats
        .map(
          (cat) =>
            ordered.find(
              (c) => canonicalizeCategoryName(c.name) === canonicalizeCategoryName(cat),
            )?.id,
        )
        .filter((id): id is string => !!id)
      if (matchedIds.length > 0) {
        const existing = form.getValues("categoryIds") ?? []
        const merged = Array.from(new Set([...existing, ...matchedIds]))
        form.setValue("categoryIds", merged)
        form.setValue("productCategoryId", merged[0])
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

    form.setValue("name", data.contractName, AI_FILLED)
    if (data.contractNumber) form.setValue("contractNumber", data.contractNumber, AI_FILLED)
    form.setValue("contractType", data.contractType, AI_FILLED)
    form.setValue("effectiveDate", data.effectiveDate ?? "", AI_FILLED)
    form.setValue("expirationDate", data.expirationDate ?? "", AI_FILLED)
    const payPeriod = deriveRebatePayPeriod(data.rebatePayPeriod, data.terms)
    if (payPeriod) {
      form.setValue("performancePeriod", payPeriod)
      form.setValue("rebatePayPeriod", payPeriod)
    }
    if (data.totalValue) {
      form.setValue("totalValue", data.totalValue, AI_FILLED)
      const years = computeContractYears(data.effectiveDate, data.expirationDate)
      form.setValue("annualValue", roundToCents(data.totalValue / years), AI_FILLED)
    }
    if (data.description) form.setValue("description", data.description, AI_FILLED)

    const prepared = prepareExtractedTerms(data.terms)
    const notes: string[] = [
      ...prepared.dropped.map(describeDroppedTerm),
      ...prepared.unknownTypeTerms.map(describeUnknownTypeTerm),
    ]
    const equipmentSchedule =
      prepared.equipmentTerms.length > 0
        ? buildEquipmentContributionSchedule({
            term: prepared.equipmentTerms[0]!,
            paymentCadence: data.paymentCadence,
            termMonths: data.termMonths,
            capitalCost: data.capitalCost,
          })
        : null
    if (equipmentSchedule) {
      notes.push(
        `"${equipmentSchedule.termName}" is an equipment contribution schedule. Its ${equipmentSchedule.rows.length} scheduled amounts were put on the capital schedule below, not into rebate tiers.`,
        ...equipmentSchedule.warnings,
      )
      if (data.contractType !== "tie_in" && data.contractType !== "capital") {
        form.setValue("contractType", "tie_in")
        notes.push(
          "The contract type was set to Tie-In because the contract carries an equipment contribution schedule.",
        )
      }
    } else if (prepared.equipmentTerms.length > 0) {
      notes.push(
        `"${prepared.equipmentTerms[0]!.termName ?? "Equipment schedule"}" looks like an equipment contribution schedule but carries no amounts. Enter the per-period amounts on the capital item.`,
      )
    }
    for (const extra of prepared.equipmentTerms.slice(1)) {
      notes.push(
        `"${extra.termName ?? "Equipment schedule"}" is a second equipment schedule and was not added. Enter it on the capital item by hand.`,
      )
    }

    if (
      data.contractType === "tie_in" ||
      data.contractType === "capital" ||
      equipmentSchedule
    ) {
      const stepMonths =
        equipmentSchedule?.cadence === "annual"
          ? 12
          : equipmentSchedule?.cadence === "semi_annual"
            ? 6
            : equipmentSchedule?.cadence === "quarterly"
              ? 3
              : 1
      const seededCapitalItem = buildSeededCapitalLineItem({
        financedTotal: resolveSeededFinancedTotal({
          capitalCost: data.capitalCost,
          totalValue: data.totalValue,
          fallback: equipmentSchedule?.total ?? form.getValues("annualValue"),
        }),
        description: data.description,
        contractName: data.contractName,
        downPayment: data.downPayment,
        interestRatePercent: data.interestRatePercent,
        termMonths: equipmentSchedule
          ? equipmentSchedule.rows.length * stepMonths
          : data.termMonths,
        paymentCadence: equipmentSchedule?.cadence ?? data.paymentCadence,
        customRows: equipmentSchedule?.rows,
      })
      setCapitalItems([seededCapitalItem])
      const seededScheduleProblem = capitalDraftsScheduleProblem([seededCapitalItem])
      if (seededScheduleProblem) {
        notes.push(`Capital schedule needs a correction before saving. ${seededScheduleProblem}`)
      }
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

    const mapBaselineType = (t: string): TermFormValues["baselineType"] => {
      if (t.toLowerCase().includes("volume") || t.toLowerCase().includes("unit")) return "volume_based"
      if (t.toLowerCase().includes("growth")) return "growth_based"
      return "spend_based"
    }

    const extractedTerms = prepared.rebateTerms
    setAiTermCount(extractedTerms.length)
    const scopes = extractedTerms.map((t) =>
      extractedTermScope(t.appliesTo, { vendorName: data.vendorName }),
    )
    setExtractedScopes(
      extractedTerms.map((t, i) => ({
        termName: t.termName,
        appliesTo: scopes[i]?.appliesTo === "all_products" ? null : (t.appliesTo ?? null),
      })),
    )
    const productCategoryLabels = [data.productCategory, ...(data.productCategories ?? [])]
      .map((c) => c?.trim() ?? "")
      .filter((c) => c.length > 0)
    setExtractedCategoryNames(productCategoryLabels)
    const scopeLabels = scopes
      .map((sc) => sc.scopeLabel)
      .filter((l): l is string => !!l)
    const labelsToResolve = [...productCategoryLabels, ...scopeLabels]
    let resolvedScopes: Record<string, { id: string; name: string }[]> = {}
    if (labelsToResolve.length > 0) {
      try {
        resolvedScopes = await resolveExtractedScopeCategories(labelsToResolve, {
          vendorName: data.vendorName,
        })
      } catch (err) {
        console.error("[new-contract] resolveExtractedScopeCategories failed", err)
      }
    }
    const extractedCategoryIds = extractedContractCategoryIds({
      existingCategoryIds: form.getValues("categoryIds"),
      labels: labelsToResolve,
      resolved: resolvedScopes,
    })
    if (extractedCategoryIds.length > 0) {
      form.setValue("categoryIds", extractedCategoryIds, AI_FILLED)
      form.setValue("productCategoryId", extractedCategoryIds[0], AI_FILLED)
    }
    if (extractedTerms.length > 0) {
      setTerms(
        extractedTerms.map((t, termIdx) => {
          const termType: TermFormValues["termType"] = t.mappedTermType
          const baselineType = mapBaselineType(t.termType)
          const scope = scopes[termIdx]!
          const scopeMatches = scope.scopeLabel ? (resolvedScopes[scope.scopeLabel] ?? []) : []
          if (scope.appliesTo === "specific_category") {
            notes.push(
              scopeMatches.length > 0
                ? `"${t.termName}" is limited to ${scope.scopeLabel ? `"${scope.scopeLabel}"` : "a category"}: its scope was set to ${scopeMatches.map((m) => m.name).join(", ")}. Check it.`
                : `"${t.termName}" is limited to ${scope.scopeLabel ? `"${scope.scopeLabel}"` : "a category"}, which matches none of your categories. Choose its category before saving.`,
            )
          }
          const sortedTiers = [...(t.tiers ?? [])].sort(
            (a, b) => (a.tierNumber ?? 0) - (b.tierNumber ?? 0),
          )
          const normalizedTiers = sortedTiers.map((tier, idx) => {
            const next = sortedTiers[idx + 1]
            const derivedSpendMax =
              next?.spendMin != null ? next.spendMin - 1 : undefined
            const tierRebateType: TierInput["rebateType"] = aiTierRebateTypeForTerm(
              termType,
              tier.rebateType,
            )
            const checked = normalizeAIRebateValueChecked(tierRebateType, tier.rebateValue)
            if (checked.rejected !== null) {
              notes.push(rejectedRebateValueMessage(t.termName, tier.tierNumber, checked.rejected))
            }
            if (checked.subOnePercent !== null) {
              notes.push(subOnePercentRebateMessage(t.termName, tier.tierNumber, checked.subOnePercent))
            }
            return {
              tierNumber: tier.tierNumber,
              spendMin: tier.spendMin ?? 0,
              spendMax: derivedSpendMax,
              rebateType: tierRebateType,
              rebateValue: checked.value,
            }
          })
          const displayRebates = normalizedTiers
            .filter((tr) => tr.rebateType === "percent_of_spend")
            .map((tr) => toDisplayRebateValue(tr.rebateType, tr.rebateValue))
          const minRebate = displayRebates.length > 0 ? Math.min(...displayRebates) : 0
          const maxRebate = displayRebates.length > 0 ? Math.max(...displayRebates) : 0
          const termLabel = termType.replace(/_/g, " ")
          const smartName = t.termName || (
            displayRebates.length === 0
              ? termLabel
              : minRebate !== maxRebate
                ? `${termLabel} (${minRebate}%-${maxRebate}%)`
                : `${termLabel} (${maxRebate}%)`
          )
          return {
            termName: smartName,
            termType,
            baselineType,
            evaluationPeriod: extractedEvaluationPeriod(t) ?? "annual",
            paymentTiming: "quarterly" as const,
            appliesTo: scope.appliesTo,
            ...(scope.appliesTo === "specific_category"
              ? { scopedCategoryIds: scopeMatches.map((m) => m.id) }
              : {}),
            rebateMethod: "cumulative" as const,
            effectiveStart: data.effectiveDate ?? "",
            effectiveEnd: data.expirationDate ?? "",
            tiers: normalizedTiers,
          }
        })
      )
    }
    setExtractionNotes(Array.from(new Set(notes)))
    if (notes.length > 0) {
      toast.warning(
        `${notes.length} extraction ${notes.length === 1 ? "note needs" : "notes need"} review. See "Extraction notes" on the form.`,
        { duration: 10_000 },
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

  function termScopesAreChosen(): boolean {
    const missing = missingCategoryScopeTerms(terms)
    if (missing.length === 0) {
      const outsideWarning = termsOutsideContractWindowWarning(
        termsOutsideContractWindow(terms, {
          effectiveDate: form.getValues("effectiveDate"),
          expirationDate: form.getValues("expirationDate"),
        }),
      )
      if (outsideWarning) toast.warning(outsideWarning)
      return true
    }
    toast.error(
      `Choose a category for ${missing.map((n) => `"${n}"`).join(", ")}, or set the Product Scope to All Products, before saving.`,
    )
    return false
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

    const capitalType =
      form.getValues("contractType") === "tie_in" || form.getValues("contractType") === "capital"
    const scheduleProblem = capitalType ? capitalDraftsScheduleProblem(capitalItems) : null
    if (scheduleProblem) {
      toast.error(`Fix the capital schedule before saving. ${scheduleProblem}`, {
        duration: 12_000,
      })
      return
    }

    if (!termScopesAreChosen()) return

    if (extractionComplete) {
      const scopeWarnings = findTermScopeWarnings({
        terms: terms.map((t) => ({
          termName: t.termName,
          appliesTo: t.appliesTo,
          extractedAppliesTo:
            extractedScopes.find((e) => e.termName === t.termName)?.appliesTo ?? null,
        })),
        categories: [...extractedCategoryNames, ...liveCategories.map((c) => c.name)],
      })
      if (
        scopeWarnings.length > 0 &&
        typeof window !== "undefined" &&
        !window.confirm(
          `${scopeWarnings.map((w) => w.message).join("\n\n")}\n\nCreate the contract anyway?`,
        )
      ) {
        return
      }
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
    const savedType = form.getValues("contractType")
    const capitalItemsToSave =
      savedType === "tie_in" || savedType === "capital" ? capitalItems : []
    for (const it of capitalItemsToSave) {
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
    const customSchedule = customScheduleRowsToSave(capitalItemsToSave)
    if (customSchedule.unsupported) {
      toast.warning(
        "Per-period capital amounts are saved only when the contract has one capital item. The even-split schedule was kept.",
      )
    } else if (customSchedule.rows.length > 0) {
      const res = await saveCustomCapitalScheduleSafe(contractId, { rows: customSchedule.rows })
      if (!res.ok) {
        toast.error(`Contract saved, but the capital schedule failed to persist: ${res.error}`)
      } else {
        warnRecomputeFailures("Capital schedule", res.data)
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
        if (isLast) {
          warnRecomputeFailures("Pricing import", res.data)
        }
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
    if (!termScopesAreChosen()) return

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

        {extractionNotes.length > 0 && (
          <Card
            className="border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30"
            data-testid="extraction-notes"
          >
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Extraction notes</CardTitle>
              <CardDescription>
                Check these before saving. Nothing was changed silently.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {extractionNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <ContractFormBasicInfo
          form={form}
          vendors={vendors}
          categories={liveCategories}
          listPriceHint={listPriceSumHint(sumListPrices(pricingItems))}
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

        {(watchedContractType === "tie_in" ||
          watchedContractType === "capital") && (
          <CapitalLineItemsEditor
            items={capitalItems}
            onChange={setCapitalItems}
            effectiveDate={watchedEffective}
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
                contractDates={{ effectiveDate: watchedEffective, expirationDate: watchedExpiration }}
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
