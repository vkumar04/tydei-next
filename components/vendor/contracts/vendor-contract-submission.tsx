"use client"

// read-only-guard-skip: rendered only by the vendor new contract page, which redirects read-only users (redirectUnlessCanMutate)

import { clientErrorMessage } from "@/lib/action-result"
import { listPriceSumHint, sumListPrices } from "@/lib/contracts/list-price-sum"
import { newRowKey } from "@/hooks/use-row-keys"
import { useState, useCallback, useTransition } from "react"
import { useRouter } from "next/navigation"
import { format } from "date-fns"
import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getAssignableVendorDivisions } from "@/lib/actions/vendor-divisions"
import { getUploadUrl } from "@/lib/actions/uploads"
import {
  useCreatePendingContract,
  useSavePendingContractDraft,
} from "@/hooks/use-pending-contracts"
import {
  MAX_SUBMISSION_FACILITIES,
  type CreatePendingContractInput,
  type DraftPendingContractInput,
} from "@/lib/validators/pending-contracts"
import type { TermFormValues } from "@/lib/validators/contract-terms"
import type { ContractPricingItem } from "@/lib/actions/pricing-files"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import {
  normalizeAIRebateValueChecked,
  subOnePercentRebateMessage,
  rejectedRebateValueMessage,
} from "@/lib/contracts/rebate-value-normalize"
import {
  buildEquipmentContributionSchedule,
  describeDroppedTerm,
  describeUnknownTypeTerm,
  extractedEvaluationPeriod,
  extractedTermScope,
  prepareExtractedTerms,
} from "@/lib/ai/extracted-terms"
import { missingCategoryScopeTerms } from "@/lib/contracts/term-scope-check"

type SubmissionRebateType =
  | "percent_of_spend"
  | "fixed_rebate"
  | "fixed_rebate_per_unit"
  | "per_procedure_rebate"

function toSubmissionRebateType(raw: string | null | undefined): SubmissionRebateType {
  return raw === "fixed_rebate" ||
    raw === "fixed_rebate_per_unit" ||
    raw === "per_procedure_rebate"
    ? raw
    : "percent_of_spend"
}
import { AIExtractDialog } from "@/components/contracts/ai-extract-dialog"
import {
  parsePricingFile,
  buildPricingItems,
  type ParsedPricingFile,
} from "@/lib/utils/parse-pricing-file"
import { PricingColumnMapper } from "@/components/contracts/pricing-column-mapper"
import { PricingCategoryRemapDialog } from "@/components/pricing/pricing-category-remap-dialog"
import { toast } from "sonner"

import {
  EntryModeTabs,
  BasicInformationCard,
  GroupContractSettingsCard,
  ContractDatesCard,
  FinancialDetailsCard,
  ContractTermsCard,
  SubmissionSidebar,
  VisibilityDivisionCard,
} from "./submission"
import type { FacilityOption, PricingFileData, UploadedDoc } from "./submission"
import { VendorPhase2FieldsCard } from "./submission/vendor-phase2-fields-card"
import {
  CapitalLineItemsEditor,
  buildSeededCapitalLineItem,
  capitalDraftsScheduleProblem,
  resolveSeededFinancedTotal,
  type CapitalLineItemDraft,
} from "@/components/contracts/capital-line-items-editor"

interface VendorContractSubmissionProps {
  vendorId: string
  vendorName: string
  facilities: FacilityOption[]
}

export function VendorContractSubmission({
  vendorId,
  vendorName,
  facilities,
}: VendorContractSubmissionProps) {
  const router = useRouter()
  const create = useCreatePendingContract()
  const saveDraft = useSavePendingContractDraft()

  const [entryMode, setEntryMode] = useState<"ai" | "pdf" | "manual">("ai")
  const [contractName, setContractName] = useState("")
  const [contractType, setContractType] = useState<string>("")
  const [facilityId, setFacilityId] = useState("")
  const [effectiveDate, setEffectiveDate] = useState<Date>()
  const [expirationDate, setExpirationDate] = useState<Date>()
  const [performancePeriod, setPerformancePeriod] = useState("quarterly")
  const [rebatePayPeriod, setRebatePayPeriod] = useState("quarterly")
  const [contractTotal, setContractTotal] = useState("")
  const [description, setDescription] = useState("")
  const [isMultiFacility, setIsMultiFacility] = useState(false)
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([])
  const [gpoAffiliation, setGpoAffiliation] = useState("")
  const [division, setDivision] = useState("")
  const [vendorDivisionId, setVendorDivisionId] = useState("")
  const { data: assignableDivisions } = useQuery({
    queryKey: queryKeys.settings.assignableVendorDivisions(),
    queryFn: () => getAssignableVendorDivisions(),
  })
  const divisionChoices = assignableDivisions?.divisions ?? []
  const showDivisionSelect = divisionChoices.length > 1
  const divisionRequired = showDivisionSelect && (assignableDivisions?.restricted ?? false)
  const [capitalTieIn, setCapitalTieIn] = useState(false)
  const [tieInRef, setTieInRef] = useState("")
  const [contractTerms, setContractTerms] = useState<TermFormValues[]>([])

  const [contractNumber, setContractNumber] = useState("")
  const [annualValue, setAnnualValue] = useState("")
  const [autoRenewal, setAutoRenewal] = useState(false)
  const [terminationNoticeDays, setTerminationNoticeDays] = useState("90")
  const [capitalCost, setCapitalCost] = useState("")
  const [interestRate, setInterestRate] = useState("")
  const [termMonths, setTermMonths] = useState("")
  const [downPayment, setDownPayment] = useState("")
  const [paymentCadence, setPaymentCadence] = useState<
    "monthly" | "quarterly" | "semi_annual" | "annual"
  >("monthly")
  const [amortizationShape, setAmortizationShape] = useState<
    "symmetrical" | "custom"
  >("symmetrical")
  const [capitalItems, setCapitalItems] = useState<CapitalLineItemDraft[]>([])
  const [extractionNotes, setExtractionNotes] = useState<string[]>([])

  const [contractFile, setContractFile] = useState<File | null>(null)
  const [contractS3Key, setContractS3Key] = useState<string | null>(null)
  const [aiExtractOpen, setAiExtractOpen] = useState(false)
  const [droppedFile, setDroppedFile] = useState<File | null>(null)
  const [extractionComplete, setExtractionComplete] = useState(false)

  const [additionalDocs, setAdditionalDocs] = useState<{ _uid: string; file: File; type: string; name: string; key?: string }[]>([])
  const [pricingFile, setPricingFile] = useState<File | null>(null)
  const [pricingFileData, setPricingFileData] = useState<PricingFileData | null>(null)
  const [pricingItems, setPricingItems] = useState<ContractPricingItem[]>([])
  const [pricingMapperOpen, setPricingMapperOpen] = useState(false)
  const [pricingRawHeaders, setPricingRawHeaders] = useState<string[]>([])
  const [pricingRawRows, setPricingRawRows] = useState<Record<string, string>[]>([])
  const [pricingAutoMapping, setPricingAutoMapping] = useState<Record<string, string>>({})
  const [pricingRemapOpen, setPricingRemapOpen] = useState(false)
  const [pendingPricingItems, setPendingPricingItems] = useState<ContractPricingItem[]>([])
  const [pendingPricingCategories, setPendingPricingCategories] = useState<string[]>([])
  const [pendingPricingFileName, setPendingPricingFileName] = useState<string | null>(null)

  const [uploadedDocs, setUploadedDocs] = useState<UploadedDoc[]>([])
  const [isPending, startTransition] = useTransition()

  const handleDocUpload = useCallback(async (file: File) => {
    const { uploadUrl, key } = await getUploadUrl({
      fileName: file.name,
      contentType: file.type,
      folder: "contracts",
      size: file.size,
    })
    const put = await fetch(uploadUrl, {
      method: "PUT",
      body: file,
      headers: { "Content-Type": file.type },
    })
    if (!put.ok) throw new Error(`Upload of ${file.name} failed (${put.status})`)
    setUploadedDocs((prev) => [...prev, { name: file.name, url: key }])
    return key
  }, [])

  const handlePDFUpload = useCallback((file: File) => {
    setContractFile(file)
    setExtractionComplete(false)
    setDroppedFile(file)
    setAiExtractOpen(true)
  }, [])

  const handleClearPDF = useCallback(() => {
    if (contractS3Key) {
      setUploadedDocs((prev) => prev.filter((d) => d.url !== contractS3Key))
    }
    setContractFile(null)
    setContractS3Key(null)
    setDroppedFile(null)
    setExtractionComplete(false)
  }, [contractS3Key])

  const handleMultiFacilityChange = useCallback((checked: boolean) => {
    setIsMultiFacility(checked)
    if (!checked) setSelectedFacilities([])
  }, [])

  const handleCapitalTieInChange = useCallback((checked: boolean) => {
    setCapitalTieIn(checked)
    if (!checked) setTieInRef("")
  }, [])

  const finalizeVendorPricing = useCallback(
    (items: ContractPricingItem[], fileName: string) => {
      const cats = Array.from(
        new Set(items.map((i) => i.category).filter((c): c is string => !!c)),
      )
      const total = sumListPrices(items)
      setPricingItems(items)
      setPricingFileData({ total, categories: cats, itemCount: items.length })
      toast.success(`Loaded ${items.length} pricing items from ${fileName}`)
    },
    [],
  )

  const stageVendorPricingItems = useCallback(
    (items: ContractPricingItem[], fileName: string) => {
      const cats = Array.from(
        new Set(
          items.map((i) => i.category?.trim()).filter((c): c is string => !!c),
        ),
      )
      if (cats.length === 0) {
        finalizeVendorPricing(items, fileName)
        return
      }
      setPendingPricingItems(items)
      setPendingPricingCategories(cats)
      setPendingPricingFileName(fileName)
      setPricingRemapOpen(true)
    },
    [finalizeVendorPricing],
  )

  const processPricingFile = useCallback(
    async (file: File) => {
      let parsed: ParsedPricingFile
      try {
        parsed = await parsePricingFile(file)
      } catch (err) {
        toast.error(
          clientErrorMessage(err, "Failed to read the pricing file. Please check the format."),
        )
        return
      }
      setPricingFile(file)

      if (parsed.needsManualMapping) {
        setPricingRawHeaders(parsed.rawHeaders)
        setPricingRawRows(parsed.rawRows)
        setPricingAutoMapping(parsed.autoMapping)
        setPricingMapperOpen(true)
        return
      }

      if (parsed.items.length === 0) {
        toast.error(
          "No valid pricing items found. Check your file has columns like vendor_item_no and contract_price.",
        )
        setPricingFile(null)
        setPricingFileData(null)
        return
      }

      stageVendorPricingItems(parsed.items, file.name)
    },
    [stageVendorPricingItems],
  )

  const handlePricingMappingApply = useCallback(
    (mapping: Record<string, string>) => {
      setPricingMapperOpen(false)
      const dataRows = pricingRawRows.map((row) =>
        pricingRawHeaders.map((h) => row[h] ?? ""),
      )
      const items = buildPricingItems(dataRows, pricingRawHeaders, mapping)
      if (items.length === 0) {
        toast.error("No valid pricing items found with the selected mapping.")
        setPricingFile(null)
        return
      }
      stageVendorPricingItems(items, pricingFile?.name ?? "pricing-file")
    },
    [pricingRawHeaders, pricingRawRows, pricingFile, stageVendorPricingItems],
  )

  const handlePricingRemapApply = useCallback(
    (remap: Record<string, string>) => {
      setPricingRemapOpen(false)
      const items = pendingPricingItems.map((i) =>
        i.category && remap[i.category]
          ? { ...i, category: remap[i.category] }
          : i,
      )
      finalizeVendorPricing(items, pendingPricingFileName ?? "pricing-file")
      setPendingPricingItems([])
      setPendingPricingCategories([])
      setPendingPricingFileName(null)
    },
    [pendingPricingItems, pendingPricingFileName, finalizeVendorPricing],
  )

  const handleClearPricingFile = useCallback(() => {
    setPricingFile(null)
    setPricingFileData(null)
    setPricingItems([])
  }, [])

  if (capitalItems.length > 0 && !contractTotal) {
    const sum = capitalItems.reduce((acc, item) => acc + Math.max(0, item.contractTotal), 0)
    if (sum > 0) {
      setContractTotal(sum.toFixed(2))
    }
  }

  const [prevContractType, setPrevContractType] = useState(contractType)
  if (prevContractType !== contractType) {
    setPrevContractType(contractType)
    if (
      (contractType === "tie_in" || contractType === "capital") &&
      capitalItems.length === 0
    ) {
      setCapitalItems([
        buildSeededCapitalLineItem({
          financedTotal: Number(capitalCost) || Number(contractTotal) || 0,
          contractName,
          description,
          downPayment: Number(downPayment) || null,
          interestRatePercent: Number(interestRate) || null,
          termMonths: Number(termMonths) || null,
          paymentCadence,
        }),
      ])
    }
  }

  function handleAIExtract(
    data: ExtractedContractData,
    s3Key?: string,
    fileName?: string,
    aiPricingItems?: ContractPricingItem[],
    aiPricingCategories?: string[],
  ) {
    if (s3Key) {
      setContractS3Key(s3Key)
      if (fileName) {
        setUploadedDocs((prev) => {
          if (prev.some((d) => d.url === s3Key)) return prev
          return [...prev, { name: fileName, url: s3Key }]
        })
      }
    }
    setExtractionComplete(true)

    setContractName(data.contractName)
    if (data.contractNumber) setContractNumber(data.contractNumber)
    setContractType(data.contractType)
    if (data.effectiveDate) {
      const effDate = new Date(data.effectiveDate)
      if (!isNaN(effDate.getTime())) setEffectiveDate(effDate)
    }
    if (data.expirationDate) {
      const expDate = new Date(data.expirationDate)
      if (!isNaN(expDate.getTime())) setExpirationDate(expDate)
    }
    if (data.totalValue) setContractTotal(String(data.totalValue))
    const prepared = prepareExtractedTerms(data.terms)
    const extractedTerms = prepared.rebateTerms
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
        `"${equipmentSchedule.termName}" is an equipment contribution schedule. Its ${equipmentSchedule.rows.length} scheduled amounts were put on the capital schedule, not into rebate tiers.`,
        ...equipmentSchedule.warnings,
      )
      setContractType("tie_in")
      setAmortizationShape("custom")
    } else if (prepared.equipmentTerms.length > 0) {
      notes.push(
        `"${prepared.equipmentTerms[0]!.termName ?? "Equipment schedule"}" looks like an equipment contribution schedule but carries no amounts. Enter the per-period amounts on the capital item.`,
      )
    }
    const variablePayPeriodNote = extractedTerms
      .filter((t) => t.hasVariablePayPeriods && t.payPeriodDetail)
      .map((t) => `[${t.termName}] Variable pay period: ${t.payPeriodDetail}`)
      .join(" | ")
    const mergedDescription = [data.description, variablePayPeriodNote]
      .filter((s): s is string => Boolean(s && s.trim()))
      .join(" — ")
    if (mergedDescription) setDescription(mergedDescription)

    if (data.capitalCost) {
      setCapitalCost(String(data.capitalCost))
      setCapitalTieIn(true)
    }
    if (data.termMonths) setTermMonths(String(data.termMonths))
    if (data.interestRatePercent) {
      setInterestRate(String(data.interestRatePercent))
    }
    if (data.paymentCadence) setPaymentCadence(data.paymentCadence)
    if (data.downPayment) setDownPayment(String(data.downPayment))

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
          fallback: equipmentSchedule?.total,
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
        notes.push(`Capital schedule needs a correction before submitting. ${seededScheduleProblem}`)
      }
    }

    if (!facilityId && facilities.length > 0) {
      setFacilityId(facilities[0].id)
    }

    if (extractedTerms.length > 0) {
      setContractTerms(
        extractedTerms.map((t) => {
          const termType: TermFormValues["termType"] = t.mappedTermType

          const defaultBaselineForTermType = (
            tt: TermFormValues["termType"],
          ): TermFormValues["baselineType"] => {
            switch (tt) {
              case "volume_rebate":
              case "rebate_per_use":
              case "po_rebate":
              case "payment_rebate":
              case "capitated_pricing_rebate":
                return "volume_based"
              default:
                return "spend_based"
            }
          }
          const defaultRebateMethodForTermType = (
            tt: TermFormValues["termType"],
          ): TermFormValues["rebateMethod"] => {
            switch (tt) {
              case "volume_rebate":
                return "marginal"
              case "market_share":
              case "compliance_rebate":
              case "fixed_fee":
              case "locked_pricing":
              case "price_reduction":
              case "market_share_price_reduction":
              case "capitated_price_reduction":
                return "cumulative"
              default:
                return "cumulative"
            }
          }

          const baselineType: TermFormValues["baselineType"] =
            t.baselineType ?? defaultBaselineForTermType(termType)
          const rebateMethod: TermFormValues["rebateMethod"] =
            t.rebateMethod ?? defaultRebateMethodForTermType(termType)
          const evaluationPeriod: string = extractedEvaluationPeriod(t) ?? "annual"
          const paymentTiming: string = t.paymentTiming ?? "quarterly"
          const scope = extractedTermScope(t.appliesTo, { vendorName: data.vendorName })
          const appliesTo: string = scope.appliesTo
          if (scope.appliesTo === "specific_category") {
            notes.push(
              `"${t.termName}" is limited to ${scope.scopeLabel ? `"${scope.scopeLabel}"` : "a category"}. Choose its category before submitting.`,
            )
          }

          return {
            termName: t.termName,
            termType,
            baselineType,
            evaluationPeriod,
            paymentTiming,
            appliesTo,
            rebateMethod,
            effectiveStart: data.effectiveDate ?? "",
            effectiveEnd: data.expirationDate ?? "",
            volumeType: t.volumeType,
            spendBaseline: t.spendBaseline,
            volumeBaseline: t.volumeBaseline,
            growthBaselinePercent: t.growthBaselinePercent,
            desiredMarketShare: t.desiredMarketShare,
            scopedCategoryIds: t.scopedCategoryIds,
            scopedItemNumbers: t.scopedItemNumbers,
            cptCodes: t.cptCodes,
            tiers: (t.tiers ?? []).map((tier) => {
              const tierType = toSubmissionRebateType(tier.rebateType)
              const checked = normalizeAIRebateValueChecked(tierType, tier.rebateValue)
              if (checked.rejected !== null) {
                notes.push(rejectedRebateValueMessage(t.termName, tier.tierNumber, checked.rejected))
              }
              if (checked.subOnePercent !== null) {
                notes.push(subOnePercentRebateMessage(t.termName, tier.tierNumber, checked.subOnePercent))
              }
              return {
              tierNumber: tier.tierNumber,
              tierName: tier.tierName ?? null,
              spendMin: tier.spendMin ?? 0,
              spendMax: undefined,
              volumeMin: tier.volumeMin,
              volumeMax: undefined,
              marketShareMin: tier.marketShareMin,
              marketShareMax: undefined,
              rebateType: tierType,
              rebateValue: checked.value,
              }
            }),
          }
        })
      )
    }

    if (aiPricingItems && aiPricingItems.length > 0) {
      stageVendorPricingItems(aiPricingItems, fileName ?? "pricing-file")
    } else if (aiPricingCategories && aiPricingCategories.length > 0) {
      setPricingFileData((prev) => ({
        total: prev?.total ?? 0,
        itemCount: prev?.itemCount ?? 0,
        categories: Array.from(
          new Set([...(prev?.categories ?? []), ...aiPricingCategories]),
        ),
      }))
    }

    setExtractionNotes(Array.from(new Set(notes)))
    if (notes.length > 0) {
      toast.warning(
        `${notes.length} extraction ${notes.length === 1 ? "note needs" : "notes need"} review. See "Extraction notes" on the form.`,
        { duration: 10_000 },
      )
    }
    toast.success("Contract data extracted and populated")
    setEntryMode("manual")
  }

  const buildPayloadFor = (
    facId: string | undefined,
    facilityCount: number,
  ): CreatePendingContractInput => ({
    vendorId,
    vendorName,
    contractName,
    contractType: contractType as CreatePendingContractInput["contractType"],
    facilityId: facId,
    facilityName: facId
      ? facilities.find((f) => f.id === facId)?.name
      : undefined,
    effectiveDate: effectiveDate ? effectiveDate.toISOString().split("T")[0] : undefined,
    expirationDate: expirationDate ? expirationDate.toISOString().split("T")[0] : undefined,
    totalValue: contractTotal ? parseFloat(contractTotal) : undefined,
    terms: contractTerms.length > 0 ? contractTerms : undefined,
    documents: uploadedDocs.length > 0 ? uploadedDocs : undefined,
    notes: description || undefined,
    division: division || undefined,
    ...(showDivisionSelect && { vendorDivisionId: vendorDivisionId || null }),
    tieInContractId:
      isMultiFacility && facilityCount > 1
        ? undefined
        : tieInRef || undefined,
    gpoAffiliation: gpoAffiliation || undefined,
    performancePeriod: (performancePeriod || undefined) as
      | "monthly"
      | "quarterly"
      | "semi_annual"
      | "annual"
      | undefined,
    rebatePayPeriod: (rebatePayPeriod || undefined) as
      | "monthly"
      | "quarterly"
      | "semi_annual"
      | "annual"
      | undefined,
    contractNumber: contractNumber || undefined,
    annualValue: annualValue ? parseFloat(annualValue) : undefined,
    autoRenewal: autoRenewal || undefined,
    terminationNoticeDays: terminationNoticeDays
      ? parseInt(terminationNoticeDays, 10)
      : undefined,
    ...(contractType === "capital" || contractType === "tie_in"
      ? {
          ...(capitalItems.length === 0 && {
            capitalCost: capitalCost ? parseFloat(capitalCost) : undefined,
            interestRate: interestRate
              ? parseFloat(interestRate) / 100
              : undefined,
            termMonths: termMonths ? parseInt(termMonths, 10) : undefined,
            downPayment: downPayment ? parseFloat(downPayment) : undefined,
            paymentCadence,
          }),
          amortizationShape: capitalItems.some(
            (it) => it.paymentType === "variable" && (it.customRows?.length ?? 0) > 0,
          )
            ? ("custom" as const)
            : amortizationShape,
        }
      : {}),
    ...((contractType === "capital" || contractType === "tie_in") && capitalItems.length > 0 && {
      capitalLineItems: capitalItems.map((it) => ({
        description: it.description,
        itemNumber: it.itemNumber || null,
        serialNumber: it.serialNumber || null,
        contractTotal: it.contractTotal,
        initialSales: it.initialSales,
        interestRate: Math.min(1, Math.max(0, it.interestRatePercent / 100)),
        termMonths: it.termMonths,
        paymentType: it.paymentType,
        paymentCadence: it.paymentCadence,
        ...(it.paymentType === "variable" && it.customRows && it.customRows.length > 0
          ? { customRows: it.customRows }
          : {}),
      })),
    }),
    pricingData: pricingItems.length > 0
      ? {
          fileName: pricingFile?.name ?? "pricing",
          itemCount: pricingItems.length,
          totalValue: pricingFileData?.total ?? 0,
          categories: pricingFileData?.categories ?? [],
          items: pricingItems,
          uploadedAt: new Date().toISOString(),
        }
      : undefined,
  })


  function handleSaveDraft() {
    if (!contractName.trim()) {
      toast.error("Give the draft a contract name before saving it.")
      return
    }
    if (additionalDocs.some((d) => !d.key)) {
      toast.error("Wait for the additional documents to finish uploading, then save the draft again.")
      return
    }
    const draftFacilities = isMultiFacility
      ? selectedFacilities.filter(Boolean)
      : facilityId
        ? [facilityId]
        : []
    if (draftFacilities.length > 1) {
      toast.error(
        "A draft is saved for one facility. Choose a single facility to save a draft, or submit to all of them now.",
      )
      return
    }
    if (divisionRequired && !vendorDivisionId) {
      toast.error("Choose which of your divisions this contract belongs to")
      return
    }
    const payload = buildPayloadFor(draftFacilities[0], draftFacilities.length)
    const draft: DraftPendingContractInput = {
      ...payload,
      contractType: contractType ? payload.contractType : undefined,
    }
    saveDraft.mutate(draft, {
      onSuccess: () => router.push("/vendor/contracts/pending"),
    })
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (additionalDocs.some((d) => !d.key)) {
      toast.error("Wait for the additional documents to finish uploading, then submit again.")
      return
    }
    const missingScope = missingCategoryScopeTerms(contractTerms)
    if (missingScope.length > 0) {
      toast.error(
        `Choose a category for ${missingScope.map((n) => `"${n}"`).join(", ")}, or set the Product Scope to All Products, before submitting.`,
      )
      return
    }

    const capitalType = contractType === "capital" || contractType === "tie_in"
    const scheduleProblem = capitalType ? capitalDraftsScheduleProblem(capitalItems) : null
    if (scheduleProblem) {
      toast.error(`Fix the capital schedule before submitting. ${scheduleProblem}`, {
        duration: 12_000,
      })
      return
    }

    const facilityIdsToSubmit: string[] = isMultiFacility
      ? selectedFacilities.filter(Boolean)
      : facilityId
        ? [facilityId]
        : []

    const standalone = facilities.length === 0
    const submitTargets: (string | undefined)[] = standalone
      ? [undefined]
      : facilityIdsToSubmit

    if (submitTargets.length > MAX_SUBMISSION_FACILITIES) {
      toast.error(
        `You can submit to at most ${MAX_SUBMISSION_FACILITIES} facilities at once. You selected ${submitTargets.length}; submit them in smaller groups.`,
      )
      return
    }

    if (
      !contractName ||
      !contractType ||
      submitTargets.length === 0 ||
      !effectiveDate ||
      !expirationDate
    ) {
      toast.error("Please fill in all required fields")
      return
    }

    if (divisionRequired && !vendorDivisionId) {
      toast.error("Choose which of your divisions this contract belongs to")
      return
    }

    const termMissingTiers = contractTerms.find(
      (t) => !t.tiers || t.tiers.length === 0,
    )
    if (termMissingTiers) {
      toast.error(
        `"${termMissingTiers.termName || "A rebate term"}" has no tiers. Add at least one tier in the Rebate Terms section before submitting.`,
      )
      return
    }

    const submission = buildPayloadFor(undefined, facilityIdsToSubmit.length)

    startTransition(async () => {
        const outcome = await create
          .mutateAsync({
            submission,
            targets: submitTargets.map((facId) => ({
              facilityId: facId,
              facilityName: facId ? facilities.find((f) => f.id === facId)?.name : undefined,
            })),
          })
          .catch(() => null)
        if (!outcome) return
        const { results } = outcome
        const failures = results
          .map((r, i) =>
            r.status === "rejected"
              ? {
                  facilityName:
                    facilities.find((f) => f.id === submitTargets[i])?.name ??
                    submitTargets[i] ??
                    "your organization",
                  error: r.reason,
                }
              : null,
          )
          .filter((x): x is { facilityName: string; error: string } => x !== null)
        const successes = results.length - failures.length
        if (
          results.some(
            (r) => r.status === "fulfilled" && "refreshIncomplete" in r.value && r.value.refreshIncomplete,
          )
        ) {
          toast.warning(
            "The contract was activated, but the facility's rebate figures could not be refreshed. The facility can recompute them.",
            { duration: 12_000 },
          )
        }
        if (failures.length === 0) {
          const autoActivated = results.every(
            (r) =>
              r.status === "fulfilled" &&
              (r.value as { status?: string } | undefined)?.status ===
                "approved",
          )
          toast.success(
            autoActivated
              ? successes === 1
                ? "Contract created and activated"
                : `Contract created and activated for ${successes} facilities`
              : successes === 1
                ? "Contract submitted for review"
                : `Contract submitted to ${successes} facilities`,
          )
          router.push("/vendor/contracts")
          return
        }
        const detail =
          failures.length === 1
            ? `${failures[0]!.facilityName}: ${failures[0]!.error}`
            : failures.map((f) => `${f.facilityName} (${f.error})`).join("; ")
        toast.error(
          `Submitted to ${successes} of ${results.length} facilities. Failed: ${detail}`,
        )
    })
  }

  const submitting = isPending || create.isPending

  return (
    <div className="space-y-6">
      {extractionNotes.length > 0 && (
        <div
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-950/30"
          data-testid="extraction-notes"
        >
          <p className="text-sm font-semibold">Extraction notes</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {extractionNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
      <AIExtractDialog
        open={aiExtractOpen}
        onOpenChange={(o) => {
          setAiExtractOpen(o)
          if (!o) setDroppedFile(null)
        }}
        onExtracted={handleAIExtract}
        initialFile={droppedFile}
        lockedVendorName={vendorName}
      />

      <PricingColumnMapper
        open={pricingMapperOpen}
        onOpenChange={setPricingMapperOpen}
        headers={pricingRawHeaders}
        sampleRows={pricingRawRows.slice(0, 5)}
        autoMapping={pricingAutoMapping}
        onApply={handlePricingMappingApply}
      />
      <PricingCategoryRemapDialog
        open={pricingRemapOpen}
        onOpenChange={setPricingRemapOpen}
        detectedCategories={pendingPricingCategories}
        onApply={handlePricingRemapApply}
      />

      <EntryModeTabs
        entryMode={entryMode}
        onEntryModeChange={setEntryMode}
        contractFile={contractFile}
        extractionComplete={extractionComplete}
        onPDFUpload={handlePDFUpload}
        onClearPDF={handleClearPDF}
        onAIExtracted={handleAIExtract}
        additionalDocs={additionalDocs}
        onAddDoc={(file, type) => {
          setAdditionalDocs((prev) => [...prev, { _uid: newRowKey("doc"), file, type, name: file.name }])
          handleDocUpload(file)
            .then((key) =>
              setAdditionalDocs((prev) => prev.map((d) => (d.file === file ? { ...d, key } : d))),
            )
            .catch((err: unknown) => {
              setAdditionalDocs((prev) => prev.filter((d) => d.file !== file))
              toast.error(clientErrorMessage(err, `Upload of ${file.name} failed`))
            })
        }}
        onRemoveDoc={(i) => {
          const removed = additionalDocs[i]
          setAdditionalDocs((prev) => prev.filter((_, idx) => idx !== i))
          if (removed?.key) setUploadedDocs((prev) => prev.filter((d) => d.url !== removed.key))
        }}
        onChangeDocType={(i, type) => setAdditionalDocs((prev) => prev.map((d, idx) => idx === i ? { ...d, type } : d))}
        pricingFileName={pricingFile?.name ?? null}
        pricingItemCount={pricingItems.length}
        onPricingUpload={processPricingFile}
        onClearPricing={handleClearPricingFile}
      />

      <form onSubmit={handleSubmit}>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-6">
            <BasicInformationCard
              contractName={contractName}
              onContractNameChange={setContractName}
              contractType={contractType}
              onContractTypeChange={setContractType}
              division={division}
              onDivisionChange={setDivision}
              facilityId={facilityId}
              onFacilityIdChange={setFacilityId}
              facilities={facilities}
              isMultiFacility={isMultiFacility}
              onIsMultiFacilityChange={handleMultiFacilityChange}
              selectedFacilities={selectedFacilities}
              onSelectedFacilitiesChange={setSelectedFacilities}
              capitalTieIn={capitalTieIn}
              onCapitalTieInChange={handleCapitalTieInChange}
              tieInRef={tieInRef}
              onTieInRefChange={setTieInRef}
              description={description}
              onDescriptionChange={setDescription}
            />

            {showDivisionSelect && (
              <VisibilityDivisionCard
                divisions={divisionChoices}
                required={divisionRequired}
                value={vendorDivisionId}
                onChange={setVendorDivisionId}
              />
            )}

            {contractType === "grouped" && (
              <GroupContractSettingsCard
                isMultiFacility={isMultiFacility}
                onIsMultiFacilityChange={handleMultiFacilityChange}
              />
            )}

            <ContractDatesCard
              effectiveDate={effectiveDate}
              onEffectiveDateChange={setEffectiveDate}
              expirationDate={expirationDate}
              onExpirationDateChange={setExpirationDate}
              performancePeriod={performancePeriod}
              onPerformancePeriodChange={setPerformancePeriod}
              rebatePayPeriod={rebatePayPeriod}
              onRebatePayPeriodChange={setRebatePayPeriod}
            />

            <FinancialDetailsCard
              contractTotal={contractTotal}
              onContractTotalChange={setContractTotal}
              listPriceHint={listPriceSumHint(sumListPrices(pricingItems))}
            />

            <VendorPhase2FieldsCard
              contractNumber={contractNumber}
              onContractNumberChange={setContractNumber}
              annualValue={annualValue}
              onAnnualValueChange={setAnnualValue}
              autoRenewal={autoRenewal}
              onAutoRenewalChange={setAutoRenewal}
              terminationNoticeDays={terminationNoticeDays}
              onTerminationNoticeDaysChange={setTerminationNoticeDays}
              gpoAffiliation={gpoAffiliation}
              onGpoAffiliationChange={setGpoAffiliation}
              showCapital={
                contractType === "capital" || contractType === "tie_in"
              }
              capitalValuesOnItems={capitalItems.length > 0}
              capitalCost={capitalCost}
              onCapitalCostChange={setCapitalCost}
              interestRate={interestRate}
              onInterestRateChange={setInterestRate}
              termMonths={termMonths}
              onTermMonthsChange={setTermMonths}
              downPayment={downPayment}
              onDownPaymentChange={setDownPayment}
              paymentCadence={paymentCadence}
              onPaymentCadenceChange={setPaymentCadence}
              amortizationShape={amortizationShape}
              onAmortizationShapeChange={setAmortizationShape}
            />

            {(contractType === "capital" || contractType === "tie_in") && (
              <CapitalLineItemsEditor
                items={capitalItems}
                onChange={setCapitalItems}
                effectiveDate={
                  effectiveDate ? format(effectiveDate, "yyyy-MM-dd") : null
                }
              />
            )}

            <ContractTermsCard
              contractTerms={contractTerms}
              onContractTermsChange={setContractTerms}
              contractDates={{
                effectiveDate: effectiveDate ? format(effectiveDate, "yyyy-MM-dd") : null,
                expirationDate: expirationDate ? format(expirationDate, "yyyy-MM-dd") : null,
              }}
            />
          </div>

          <SubmissionSidebar
            vendorName={vendorName}
            contractFile={contractFile}
            pricingFile={pricingFile}
            pricingFileData={pricingFileData}
            uploadedDocs={uploadedDocs}
            submitting={submitting}
            savingDraft={saveDraft.isPending}
            onSaveDraft={handleSaveDraft}
            uploadingDocs={additionalDocs.some((d) => !d.key)}
            onClearPricingFile={handleClearPricingFile}
            onPricingFileSelect={processPricingFile}
            onDocUpload={handleDocUpload}
          />
        </div>
      </form>
    </div>
  )
}
