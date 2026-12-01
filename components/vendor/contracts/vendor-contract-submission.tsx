"use client"

import { newRowKey } from "@/hooks/use-row-keys"
import { useState, useCallback, useTransition } from "react"
import { useRouter } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getAssignableVendorDivisions } from "@/lib/actions/vendor-divisions"
import { getUploadUrl } from "@/lib/actions/uploads"
import { useCreatePendingContract } from "@/hooks/use-pending-contracts"
import {
  MAX_SUBMISSION_FACILITIES,
  type CreatePendingContractInput,
} from "@/lib/validators/pending-contracts"
import type { TermFormValues } from "@/lib/validators/contract-terms"
import type { ContractPricingItem } from "@/lib/actions/pricing-files"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import { normalizeAIRebateValue } from "@/lib/contracts/rebate-value-normalize"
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

  const [entryMode, setEntryMode] = useState<"ai" | "pdf" | "manual">("ai")
  const [contractName, setContractName] = useState("")
  const [contractType, setContractType] = useState<string>("")
  const [facilityId, setFacilityId] = useState("")
  const [effectiveDate, setEffectiveDate] = useState<Date>()
  const [expirationDate, setExpirationDate] = useState<Date>()
  const [performancePeriod, setPerformancePeriod] = useState("quarterly")
  const [rebatePayPeriod, setRebatePayPeriod] = useState("quarterly")
  // Charles 2026-06-10 (round 2): performance and rebate pay period are the
  // SAME — the dates card renders one control that fires both setters.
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

  // Charles 2026-04-25 (audit follow-up): vendor-mirror Phase 2 added
  // these columns to PendingContract but the submission UI never grew
  // inputs for them. Capital/tie-in submissions silently dropped the
  // financial structure on approve. State here; UI rendered below in a
  // conditional card; payload includes all of them on submit.
  const [contractNumber, setContractNumber] = useState("")
  const [annualValue, setAnnualValue] = useState("")
  const [autoRenewal, setAutoRenewal] = useState(false)
  const [terminationNoticeDays, setTerminationNoticeDays] = useState("90")
  // Capital tie-in fields — only relevant when contractType is
  // capital or tie_in. Stored as strings so empty input doesn't
  // coerce to 0.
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
  // Charles audit suggestion #4 (v0-port): vendor multi-item capital
  // editor. Empty by default; vendor opts in. Submitted as the
  // PendingContract.capitalLineItems JSON; approve drains it into
  // ContractCapitalLineItem rows on the live Contract.
  const [capitalItems, setCapitalItems] = useState<CapitalLineItemDraft[]>([])

  const [contractFile, setContractFile] = useState<File | null>(null)
  const [contractS3Key, setContractS3Key] = useState<string | null>(null)
  // Charles 2026-04-26: vendor PDF tab now uses the real AIExtractDialog
  // (mirrors facility-side `new-contract-client.tsx`). The stub regex /
  // setTimeout simulator was deleted — it never actually parsed the PDF
  // and Charles flagged "Vendor side AI not picking this information up
  // off the PDF". `droppedFile` is what we feed to AIExtractDialog as
  // `initialFile`; the dialog auto-extracts on open.
  const [aiExtractOpen, setAiExtractOpen] = useState(false)
  const [droppedFile, setDroppedFile] = useState<File | null>(null)
  const [extractionComplete, setExtractionComplete] = useState(false)

  const [additionalDocs, setAdditionalDocs] = useState<{ _uid: string; file: File; type: string; name: string; key?: string }[]>([])
  const [pricingFile, setPricingFile] = useState<File | null>(null)
  const [pricingFileData, setPricingFileData] = useState<PricingFileData | null>(null)
  const [pricingItems, setPricingItems] = useState<ContractPricingItem[]>([])
  // 2026-06-10 vendor/facility parity: shared column-mapper + category
  // realign dialogs (same flow as new-contract-client.tsx).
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

  // Charles 2026-04-26: vendor PDF tab now mirrors facility-side flow:
  // capturing the dropped file opens AIExtractDialog with initialFile so
  // it auto-runs the streaming /api/ai/extract-contract/stream pipeline.
  // The dialog calls back into handleAIExtract on accept which fills the
  // shared form state. No more filename-regex stub.
  const handlePDFUpload = useCallback((file: File) => {
    setContractFile(file)
    setExtractionComplete(false)
    setDroppedFile(file)
    setAiExtractOpen(true)
  }, [])

  const handleClearPDF = useCallback(() => {
    // Remove the contract PDF from uploaded docs if it was stored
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

  /**
   * Pricing file upload — 2026-06-10 vendor/facility parity: routes through
   * the SHARED parse/build helpers (parsePricingFile / buildPricingItems),
   * the PricingColumnMapper for files whose headers don't auto-map, and the
   * PricingCategoryRemapDialog so detected categories realign to the
   * canonical taxonomy before submission (same flow as
   * new-contract-client.tsx). The old hand-rolled header matcher silently
   * dropped files it couldn't auto-map.
   */
  const finalizeVendorPricing = useCallback(
    (items: ContractPricingItem[], fileName: string) => {
      const cats = Array.from(
        new Set(items.map((i) => i.category).filter((c): c is string => !!c)),
      )
      const total = items.reduce((sum, i) => sum + i.unitPrice, 0)
      setPricingItems(items)
      setPricingFileData({ total, categories: cats, itemCount: items.length })
      if (total > 0 && !contractTotal) {
        setContractTotal(total.toFixed(2))
      }
      toast.success(`Loaded ${items.length} pricing items from ${fileName}`)
    },
    [contractTotal],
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
          err instanceof Error
            ? err.message
            : "Failed to read the pricing file. Please check the format.",
        )
        return
      }
      setPricingFile(file)

      // Incomplete auto-mapping → open the shared column mapper instead of
      // silently failing (facility-side parity).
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

  /** Column mapper applied — rebuild items with the chosen mapping. */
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

  /** Realign dialog applied — rename detected categories, then finalize. */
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

  // Bug #13 (2026-05-24): auto-populate contractTotal from capital line
  // items sum when contractTotal is still empty. The pricing-file path
  // already auto-fills inside processPricingFile (line ~284) using
  // pricingFileData.total; this sibling effect covers capital-only
  // submissions (no pricing file) where the vendor has added one or
  // more items with explicit contractTotal costs. The two sources are
  // independent — pricing file fires synchronously inside the
  // processPricingFile callback; this effect fires whenever capitalItems
  // changes (add, edit, remove). Only fills if contractTotal is empty
  // so a vendor who manually typed a number doesn't get overwritten.
  if (capitalItems.length > 0 && !contractTotal) {
    const sum = capitalItems.reduce((acc, item) => acc + Math.max(0, item.contractTotal), 0)
    if (sum > 0) {
      setContractTotal(sum.toFixed(2))
    }
  }

  // Safety net: seed a Capital / Leased Items row whenever contractType
  // TRANSITIONS into capital/tie_in while the editor is empty — e.g. the AI
  // classified the contract as `usage` (spend-rebate tiers) and the vendor
  // corrects the type, or the type is picked manually. Mirrors the facility
  // new-contract path via the shared builder so capital always "comes up".
  // Ref-guarded → fires only on an actual type change, not on every edit.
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
    // Mark the PDF tab as having a successful extraction so the green
    // checkmark renders alongside the dialog close.
    setExtractionComplete(true)

    setContractName(data.contractName)
    if (data.contractNumber) setContractNumber(data.contractNumber)
    setContractType(data.contractType)
    // AI extractor returns null for undated / evergreen fields; skip when null.
    if (data.effectiveDate) {
      const effDate = new Date(data.effectiveDate)
      if (!isNaN(effDate.getTime())) setEffectiveDate(effDate)
    }
    if (data.expirationDate) {
      const expDate = new Date(data.expirationDate)
      if (!isNaN(expDate.getTime())) setExpirationDate(expDate)
    }
    if (data.totalValue) setContractTotal(String(data.totalValue))
    // Charles 2026-06-06: the rebate engine can't model irregular payout
    // timing, so the AI captures it as per-term free-text. Fold any
    // variable pay-period detail into the description (which becomes the
    // PendingContract.notes on submit) so it isn't lost on the vendor path.
    // Defensive: degenerate extractions (partial stream snapshots, PDFs the
    // model couldn't parse) can arrive without a terms array — guard so the
    // whole entry form doesn't crash ("Cannot read properties of undefined").
    const extractedTerms = data.terms ?? []
    const variablePayPeriodNote = extractedTerms
      .filter((t) => t.hasVariablePayPeriods && t.payPeriodDetail)
      .map((t) => `[${t.termName}] Variable pay period: ${t.payPeriodDetail}`)
      .join(" | ")
    const mergedDescription = [data.description, variablePayPeriodNote]
      .filter((s): s is string => Boolean(s && s.trim()))
      .join(" — ")
    if (mergedDescription) setDescription(mergedDescription)

    // Charles 2026-04-29 Bug B: capital/tie-in PDFs now auto-fill the
    // capital fields. Pre-fix the form's capital inputs stayed empty
    // because the mapper squashed equipment value into totalValue and
    // dropped interest / term / cadence / downPayment entirely.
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

    // Seed the Capital / Leased Items editor for capital/tie_in extractions so
    // capital is actually "grabbed" into the editor (it previously stayed empty
    // — the handler set capitalCost but never a line item). Mirrors the facility
    // new-contract path via the SAME shared builder. Best available financed
    // total: capitalCost → totalValue → 0. Vick "Not grabbing capital still"
    // 2026-06-22.
    if (data.contractType === "tie_in" || data.contractType === "capital") {
      setCapitalItems([
        buildSeededCapitalLineItem({
          financedTotal: resolveSeededFinancedTotal({
            capitalCost: data.capitalCost,
            totalValue: data.totalValue,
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

    // Auto-select first facility if none selected
    if (!facilityId && facilities.length > 0) {
      setFacilityId(facilities[0].id)
    }

    // Populate terms if extracted.
    // Charles 2026-04-25 (audit follow-up — vendor walkthrough C):
    // the prior implementation hard-coded `termType: spend_rebate`,
    // `baselineType: spend_based`, `rebateMethod: cumulative` for
    // EVERY extracted term — silently mistyping volume / growth /
    // market-share contracts as spend rebates so the engines never
    // matched the contract's actual semantics. Now we honor what
    // the AI extracted, with conservative fallbacks only when the
    // AI didn't return a value or returned something we don't
    // recognize.
    if (extractedTerms.length > 0) {
      setContractTerms(
        extractedTerms.map((t) => {
          const aiTermType = String(t.termType ?? "").trim()
          const termType: TermFormValues["termType"] = (
            [
              "spend_rebate",
              "volume_rebate",
              "rebate_per_use",
              "po_rebate",
              "payment_rebate",
              "compliance_rebate",
              "market_share",
              "fixed_fee",
              "locked_pricing",
              "price_reduction",
              "market_share_price_reduction",
              "capitated_price_reduction",
              "capitated_pricing_rebate",
              "carve_out",
            ] as const
          ).includes(aiTermType as TermFormValues["termType"])
            ? (aiTermType as TermFormValues["termType"])
            : // Legacy `growth_rebate` extractions get folded into
              // spend_rebate (the term form will set growthOnly via the
              // Baseline Calculation Method picker downstream).
              aiTermType === "growth_rebate"
              ? "spend_rebate"
              : "spend_rebate"

          // Charles 2026-04-25 (audit C2): honor what the AI returned
          // for the term shape; only fall back when the field is
          // missing. Fallbacks are termType-aware so even when the AI
          // omits the field we don't actively mistype the term as a
          // spend_based / cumulative rebate. (Charles 2026-05-25:
          // growth_rebate retired — growth is now a property of
          // spend_rebate via growthOnly, so no special baseline branch.)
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
              // market_share / compliance / fixed_fee / locked_pricing /
              // price_reduction / market_share_price_reduction /
              // capitated_price_reduction / carve_out have no real
              // spend-baseline semantics — keep spend_based as the
              // schema-required default but the engines ignore it.
              default:
                return "spend_based"
            }
          }
          const defaultRebateMethodForTermType = (
            tt: TermFormValues["termType"],
          ): TermFormValues["rebateMethod"] => {
            // Tier-engine `marginal` makes sense for ordered $/unit
            // ladders (spend, volume); flat-trigger types are always
            // cumulative-equivalent. Bias to `marginal` for volume_rebate
            // so AI-extracted volume contracts compute correctly when
            // the AI omits the field. (growth_rebate retired 2026-05-25;
            // spend_rebate stays cumulative even when growthOnly=true.)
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
          const evaluationPeriod: string = t.evaluationPeriod ?? "annual"
          const paymentTiming: string = t.paymentTiming ?? "quarterly"
          const appliesTo: string = t.appliesTo ?? "all_products"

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
            // Charles 2026-04-25 (audit Bug 2): honor every term-level
            // baseline / scope / procedure field the AI returned.
            // Pre-fix the mapper dropped these even when the
            // extractedContractSchema delivered them, so the
            // resulting pending row had nothing for the engine to
            // match on after approval.
            volumeType: t.volumeType,
            spendBaseline: t.spendBaseline,
            volumeBaseline: t.volumeBaseline,
            growthBaselinePercent: t.growthBaselinePercent,
            desiredMarketShare: t.desiredMarketShare,
            scopedCategoryIds: t.scopedCategoryIds,
            scopedItemNumbers: t.scopedItemNumbers,
            cptCodes: t.cptCodes,
            tiers: (t.tiers ?? []).map((tier) => ({
              tierNumber: tier.tierNumber,
              tierName: tier.tierName ?? null,
              spendMin: tier.spendMin ?? 0,
              // 2026-04-26: AI no longer extracts spendMax /
              // volumeMax / marketShareMax (Anthropic 24-optional-
              // param schema limit). Engine derives each tier's
              // ceiling from the next tier's min anyway.
              spendMax: undefined,
              // Charles 2026-04-25 (audit Bug 2): per-tier volume /
              // market-share thresholds. Without these the volume +
              // market-share engines collapse the ladder to a single
              // tier (every tier starts at 0).
              volumeMin: tier.volumeMin,
              volumeMax: undefined,
              marketShareMin: tier.marketShareMin,
              marketShareMax: undefined,
              // Charles 2026-04-25 audit pass-2 B2: honor the AI's
              // tier.rebateType (the schema accepts percent_of_spend /
              // fixed_rebate / fixed_rebate_per_unit / per_procedure_rebate).
              // Hardcoding percent_of_spend was silently mistyping
              // every market_share / fixed_fee / volume contract:
              // a $1500/period flat payout was stored as 15% of spend.
              rebateType: ((tier.rebateType ?? "percent_of_spend") as
                | "percent_of_spend"
                | "fixed_rebate"
                | "fixed_rebate_per_unit"
                | "per_procedure_rebate"),
              // Charles R5.25 — AI often returns "3" for 3%; the DB
              // stores percent_of_spend as a fraction (0.03). Other
              // rebate types are flat dollars and don't normalize.
              rebateValue: normalizeAIRebateValue(
                tier.rebateType ?? "percent_of_spend",
                tier.rebateValue,
              ),
            })),
          }
        })
      )
    }

    // 2026-06-15 (Vick "vendor side is not mapping categories for price
    // file"): a price file dropped INSIDE the AI extraction dialog returns
    // its rows + categories via these params. The vendor handler used to
    // take only (data, s3Key, fileName) — so the AI-dialog pricing path
    // silently dropped them and the category-realign dialog never fired
    // (facility-side new-contract-client.tsx already staged these). Route
    // them through stageVendorPricingItems so detected categories realign
    // to the canonical taxonomy, same as the explicit pricing-file dropzone.
    if (aiPricingItems && aiPricingItems.length > 0) {
      stageVendorPricingItems(aiPricingItems, fileName ?? "pricing-file")
    } else if (aiPricingCategories && aiPricingCategories.length > 0) {
      // No item rows but the model surfaced categories — keep them visible.
      setPricingFileData((prev) => ({
        total: prev?.total ?? 0,
        itemCount: prev?.itemCount ?? 0,
        categories: Array.from(
          new Set([...(prev?.categories ?? []), ...aiPricingCategories]),
        ),
      }))
    }

    toast.success("Contract data extracted and populated")
    setEntryMode("manual")
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (additionalDocs.some((d) => !d.key)) {
      toast.error("Wait for the additional documents to finish uploading, then submit again.")
      return
    }

    // Charles audit round-1 vendor C1: multi-facility submission used
    // to silently take only selectedFacilities[0]. The remaining
    // selections were dropped — vendor saw "Submitted" but only one
    // facility got the row. Now: when isMultiFacility, fan out one
    // PendingContract per selected facility so the GPO membership all
    // receive it. Single-facility path unchanged.
    const facilityIdsToSubmit: string[] = isMultiFacility
      ? selectedFacilities.filter(Boolean)
      : facilityId
        ? [facilityId]
        : []

    // Charles 2026-07-27: the picker now only offers facilities this vendor
    // actually deals with (lib/vendors/related-facilities.ts), so a standalone
    // vendor legitimately has none to pick. That is the one-way flow — the
    // contract is the vendor's OWN (facilityId null) — not a missing required
    // field, so submit exactly one facility-less payload instead of blocking.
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

    // The server schema requires every rebate term to carry at least one
    // tier (a term with an empty rebate ladder can't be approved into a
    // working contract). AI extraction can populate a term's name without
    // any tiers, so catch it here with a clear message that points at the
    // Rebate Terms section — otherwise the server rejects with an opaque
    // "Each term must have at least one tier" that the fan-out toast used
    // to swallow (Vick 2026-06-17, "vendor contract entry fails").
    const termMissingTiers = contractTerms.find(
      (t) => !t.tiers || t.tiers.length === 0,
    )
    if (termMissingTiers) {
      toast.error(
        `"${termMissingTiers.termName || "A rebate term"}" has no tiers. Add at least one tier in the Rebate Terms section before submitting.`,
      )
      return
    }

    startTransition(async () => {

    const buildPayloadFor = (
      facId: string | undefined,
    ): CreatePendingContractInput => ({
      vendorId,
      vendorName,
      contractName,
      contractType: contractType as CreatePendingContractInput["contractType"],
      facilityId: facId,
      facilityName: facId
        ? facilities.find((f) => f.id === facId)?.name
        : undefined,
      effectiveDate: effectiveDate.toISOString().split("T")[0],
      expirationDate: expirationDate.toISOString().split("T")[0],
      totalValue: contractTotal ? parseFloat(contractTotal) : undefined,
      terms: contractTerms.length > 0 ? contractTerms : undefined,
      documents: uploadedDocs.length > 0 ? uploadedDocs : undefined,
      notes: description || undefined,
      division: division || undefined,
      ...(showDivisionSelect && { vendorDivisionId: vendorDivisionId || null }),
      // Charles audit deferred-fix: tieInContractId is facility-scoped
      // (the parent capital contract belongs to ONE facility). On
      // multi-facility fan-out, only the facility whose contract was
      // actually selected as the tie-in target should receive the
      // reference. For all other facilities in the fan-out, drop it.
      // The vendor must follow up with a per-facility tie-in once the
      // approved contracts exist on each facility's side.
      tieInContractId:
        isMultiFacility && facilityIdsToSubmit.length > 1
          ? undefined
          : tieInRef || undefined,
      // Charles 2026-04-25 (audit follow-up): all Phase-2 fields now
      // sent. The form gathers everything PendingContract supports;
      // approvePendingContract ports them onto the real Contract on
      // approve. Capital tie-in fields only have meaningful values
      // when contractType is capital or tie_in — for other types
      // they're empty strings → undefined and skipped server-side.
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
            capitalCost: capitalCost ? parseFloat(capitalCost) : undefined,
            interestRate: interestRate
              ? parseFloat(interestRate) / 100 // user enters %, schema stores fraction
              : undefined,
            termMonths: termMonths ? parseInt(termMonths, 10) : undefined,
            downPayment: downPayment ? parseFloat(downPayment) : undefined,
            paymentCadence,
            amortizationShape,
          }
        : {}),
      // Charles audit suggestion #4 (v0-port): multi-item capital
      // (drained into ContractCapitalLineItem rows on approve).
      ...(capitalItems.length > 0 && {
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

      try {
        const { results } = await create.mutateAsync({
          submission: buildPayloadFor(undefined),
          targets: submitTargets.map((facId) => ({
            facilityId: facId,
            facilityName: facId ? facilities.find((f) => f.id === facId)?.name : undefined,
          })),
        })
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
        if (failures.length === 0) {
          // Charles 2026-07-27: in one-way mode the server materializes the
          // contract immediately and returns the row already flipped to
          // "approved" — telling the vendor it's "submitted for review" when
          // nobody is going to review it is the confusion behind the original
          // report. Read the status back rather than assuming.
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
        // Surface the actual rejection reason — not just the facility name —
        // so a failed submission is debuggable from the toast alone (the
        // reason was previously captured but dropped). Single-facility is the
        // common case; show its error inline.
        const detail =
          failures.length === 1
            ? `${failures[0]!.facilityName}: ${failures[0]!.error}`
            : failures.map((f) => `${f.facilityName} (${f.error})`).join("; ")
        toast.error(
          `Submitted to ${successes} of ${results.length} facilities. Failed: ${detail}`,
        )
      } catch {
        // toast already shown by mutationCache global error handler; nothing else to do
      }
    })
  }

  const submitting = isPending || create.isPending

  return (
    <div className="space-y-6">
      {/* Charles 2026-04-26: shared AIExtractDialog (same component the
          facility-side `new-contract-client.tsx` uses) drives the PDF
          tab. `initialFile` makes the dialog auto-run extraction the
          moment the vendor drops a PDF; the EntryModeTabs PDF tab just
          captures the file. */}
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

      {/* 2026-06-10 vendor/facility parity: shared pricing-file dialogs. */}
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
              toast.error(err instanceof Error ? err.message : `Upload of ${file.name} failed`)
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
          {/* Main form (left 2/3) */}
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
            />

            {/*
             * Charles 2026-04-25 (audit follow-up): Phase-2 field
             * parity inputs. These columns exist on PendingContract
             * but had no UI surface — vendor submissions were
             * silently dropping the values at the form layer.
             * Capital tie-in fields render only when contractType
             * is capital or tie_in.
             */}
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

            {/* Charles audit suggestion #4 (v0-port): multi-item
                capital editor for tie-in / capital submissions.
                Renders alongside the legacy single-block fields
                above so vendors can either fill the single block
                (auto-converted to one line item on approve) or add
                multiple items. JSON shape persists on
                PendingContract.capitalLineItems. */}
            {(contractType === "capital" || contractType === "tie_in") && (
              <CapitalLineItemsEditor
                items={capitalItems}
                onChange={setCapitalItems}
              />
            )}

            <ContractTermsCard
              contractTerms={contractTerms}
              onContractTermsChange={setContractTerms}
            />
          </div>

          {/* Sidebar (right 1/3) */}
          <SubmissionSidebar
            vendorName={vendorName}
            contractFile={contractFile}
            pricingFile={pricingFile}
            pricingFileData={pricingFileData}
            uploadedDocs={uploadedDocs}
            submitting={submitting}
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
