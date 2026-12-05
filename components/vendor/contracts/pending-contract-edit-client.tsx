"use client"

// read-only-guard-skip: rendered only by the pending submission edit page, which redirects read-only users (redirectUnlessCanMutate)

import { clientErrorMessage } from "@/lib/action-result"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { queryKeys } from "@/lib/query-keys"
import { VENDOR_SUBMISSION_TOTALS_KEYS } from "@/hooks/use-pending-contracts"
import { PendingCapitalSchedule } from "@/components/contracts/pending-capital-schedule"
import { PendingCapitalItemFields } from "./pending-capital-item-fields"
import {
  applyCapitalItemDrafts,
  capitalItemDraftsFromStored,
  capitalItemDraftsProblem,
  storedCapitalItemsHaveCustomRows,
  withoutCustomRows,
  type PendingCapitalItemDraft,
} from "@/lib/contracts/pending-capital-items"
import {
  EDITED_SCHEDULE_REMEDY,
  pendingCapitalScheduleProblem,
  STORED_SCHEDULE_PROBLEM_PREFIX,
  STORED_SCHEDULE_REMEDY,
} from "@/lib/contracts/pending-extract"
import { formatCurrency } from "@/lib/formatting"
import {
  getVendorPendingContract,
  updatePendingContract,
  resubmitPendingContract,
  submitPendingContractDraft,
} from "@/lib/actions/pending-contracts"
import { PageHeader } from "@/components/shared/page-header"
import { Field } from "@/components/shared/forms/field"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { ArrowLeft, Save, Send, AlertCircle } from "lucide-react"
import { toast } from "sonner"
import Link from "next/link"
import type { UpdatePendingContractInput } from "@/lib/validators/pending-contracts"
import { ContractTermsCard } from "./submission/contract-terms-card"
import type { TermFormValues } from "@/lib/validators/contract-terms"
import { pendingContractStatusConfig } from "@/lib/constants"

interface PendingContractEditClientProps {
  pendingContractId: string
}

function coerceNumberOrUndefined(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v
  if (typeof v === "string") {
    const n = Number(v.replace(/[$,]/g, ""))
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

function coerceStringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: string[] = []
  for (const item of v) {
    if (typeof item === "string" && item.trim().length > 0) {
      out.push(item.trim())
    }
  }
  return out.length > 0 ? out : undefined
}

function hydrateTermsForForm(termsJson: unknown): TermFormValues[] {
  if (!Array.isArray(termsJson)) return []
  const out: TermFormValues[] = []
  for (const raw of termsJson) {
    if (!raw || typeof raw !== "object") continue
    const t = raw as Record<string, unknown>
    if (typeof t.termName !== "string" || t.termName.length === 0) continue
    const tiersRaw = Array.isArray(t.tiers) ? t.tiers : []
    const tiers = tiersRaw
      .map((rawTier, idx) => {
        if (!rawTier || typeof rawTier !== "object") return null
        const tier = rawTier as Record<string, unknown>
        const tierNumber =
          typeof tier.tierNumber === "number" ? tier.tierNumber : idx + 1
        const spendMin = coerceNumberOrUndefined(tier.spendMin) ?? 0
        const spendMax = coerceNumberOrUndefined(tier.spendMax)
        const volumeMin = coerceNumberOrUndefined(tier.volumeMin)
        const volumeMax = coerceNumberOrUndefined(tier.volumeMax)
        const marketShareMin = coerceNumberOrUndefined(tier.marketShareMin)
        const marketShareMax = coerceNumberOrUndefined(tier.marketShareMax)
        const rebateValue = coerceNumberOrUndefined(tier.rebateValue) ?? 0
        const rebateType =
          typeof tier.rebateType === "string"
            ? (tier.rebateType as TermFormValues["tiers"][number]["rebateType"])
            : "percent_of_spend"
        return {
          tierNumber,
          tierName:
            typeof tier.tierName === "string" ? tier.tierName : null,
          spendMin,
          spendMax,
          volumeMin,
          volumeMax,
          marketShareMin,
          marketShareMax,
          rebateType,
          rebateValue,
        } satisfies TermFormValues["tiers"][number]
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    out.push({
      termName: t.termName,
      termType:
        typeof t.termType === "string"
          ? (t.termType as TermFormValues["termType"])
          : "spend_rebate",
      baselineType:
        typeof t.baselineType === "string"
          ? (t.baselineType as TermFormValues["baselineType"])
          : "spend_based",
      evaluationPeriod:
        typeof t.evaluationPeriod === "string" ? t.evaluationPeriod : "annual",
      paymentTiming:
        typeof t.paymentTiming === "string" ? t.paymentTiming : "quarterly",
      appliesTo:
        typeof t.appliesTo === "string" ? t.appliesTo : "all_products",
      rebateMethod:
        typeof t.rebateMethod === "string"
          ? (t.rebateMethod as TermFormValues["rebateMethod"])
          : "cumulative",
      effectiveStart:
        typeof t.effectiveStart === "string" ? t.effectiveStart : "",
      effectiveEnd:
        typeof t.effectiveEnd === "string" ? t.effectiveEnd : "",
      volumeType:
        typeof t.volumeType === "string"
          ? (t.volumeType as TermFormValues["volumeType"])
          : undefined,
      spendBaseline: coerceNumberOrUndefined(t.spendBaseline),
      volumeBaseline: coerceNumberOrUndefined(t.volumeBaseline),
      growthBaselinePercent: coerceNumberOrUndefined(t.growthBaselinePercent),
      desiredMarketShare: coerceNumberOrUndefined(t.desiredMarketShare),
      scopedCategoryIds: coerceStringArray(t.scopedCategoryIds),
      scopedItemNumbers: coerceStringArray(t.scopedItemNumbers),
      cptCodes: coerceStringArray(t.cptCodes),
      tiers,
    })
  }
  return out
}

const CONTRACT_TYPES = [
  { value: "pricing_only", label: "Pricing Only" },
  { value: "usage", label: "Usage" },
  { value: "tie_in", label: "Tie-In" },
  { value: "capital", label: "Capital" },
  { value: "service", label: "Service" },
  { value: "grouped", label: "Grouped" },
]

function tieInReferencePatch(
  edited: string,
  stored: string,
): Pick<UpdatePendingContractInput, "tieInContractId"> {
  const next = edited.trim()
  if (next === stored.trim()) return {}
  return { tieInContractId: next === "" ? null : next }
}

export function PendingContractEditClient({ pendingContractId }: PendingContractEditClientProps) {
  const router = useRouter()
  const queryClient = useQueryClient()

  const { data: contract, isLoading } = useQuery({
    queryKey: queryKeys.pendingContracts.detail(pendingContractId),
    queryFn: () => getVendorPendingContract(pendingContractId),
    retry: false,
  })

  const [contractName, setContractName] = useState("")
  const [contractType, setContractType] = useState("")
  const [effectiveDate, setEffectiveDate] = useState("")
  const [expirationDate, setExpirationDate] = useState("")
  const [totalValue, setTotalValue] = useState("")
  const [notes, setNotes] = useState("")
  const [contractNumber, setContractNumber] = useState("")
  const [annualValue, setAnnualValue] = useState("")
  const [autoRenewal, setAutoRenewal] = useState(false)
  const [terminationNoticeDays, setTerminationNoticeDays] = useState("90")
  const [gpoAffiliation, setGpoAffiliation] = useState("")
  const [tieInRef, setTieInRef] = useState("")
  const [performancePeriod, setPerformancePeriod] = useState("")
  const [rebatePayPeriod, setRebatePayPeriod] = useState("")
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
  const [capitalItemDrafts, setCapitalItemDrafts] = useState<PendingCapitalItemDraft[]>([])
  const [contractTerms, setContractTerms] = useState<TermFormValues[]>([])
  const [saving, setSaving] = useState(false)

  const [hydratedFrom, setHydratedFrom] = useState<typeof contract>(undefined)
  if (contract && contract !== hydratedFrom) {
    setHydratedFrom(contract)
    setContractName(contract.contractName ?? "")
    setContractType(contract.contractType ?? "")
    setEffectiveDate(
      contract.effectiveDate
        ? String(contract.effectiveDate).slice(0, 10)
        : ""
    )
    setExpirationDate(
      contract.expirationDate
        ? String(contract.expirationDate).slice(0, 10)
        : ""
    )
    setTotalValue(contract.totalValue != null ? String(contract.totalValue) : "")
    setNotes(contract.notes ?? "")
    setContractNumber(contract.contractNumber ?? "")
    setAnnualValue(
      contract.annualValue != null ? String(contract.annualValue) : "",
    )
    setAutoRenewal(Boolean(contract.autoRenewal))
    setTerminationNoticeDays(
      contract.terminationNoticeDays != null
        ? String(contract.terminationNoticeDays)
        : "90",
    )
    setGpoAffiliation(contract.gpoAffiliation ?? "")
    setTieInRef(contract.tieInContractReference)
    setPerformancePeriod(contract.performancePeriod ?? "")
    setRebatePayPeriod(contract.rebatePayPeriod ?? "")
    setCapitalCost(
      contract.capitalCost != null ? String(contract.capitalCost) : "",
    )
    setInterestRate(
      contract.interestRate != null
        ? String(Number(contract.interestRate) * 100)
        : "",
    )
    setTermMonths(
      contract.termMonths != null ? String(contract.termMonths) : "",
    )
    setDownPayment(
      contract.downPayment != null ? String(contract.downPayment) : "",
    )
    setPaymentCadence(
      (contract.paymentCadence as "monthly" | "quarterly" | "semi_annual" | "annual") ??
        "monthly",
    )
    setAmortizationShape(
      (contract.amortizationShape as "symmetrical" | "custom") ??
        "symmetrical",
    )
    setCapitalItemDrafts(
      capitalItemDraftsFromStored(contract.capitalLineItems, contract.contractName),
    )
    setContractTerms(hydrateTermsForForm(contract.terms))
  }

  const hasCapitalItems = capitalItemDrafts.length > 0
  const patchCapitalItemDraft = (key: string, patch: Partial<PendingCapitalItemDraft>) => {
    setCapitalItemDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)))
  }

  const isEditable =
    contract?.status === "draft" ||
    contract?.status === "revision_requested" ||
    contract?.status === "rejected"
  const needsResubmit =
    contract?.status === "rejected" ||
    contract?.status === "revision_requested"

  const isDraft = contract?.status === "draft"

  const handleSave = async (submitDraft = false) => {
    const capitalType = contractType === "capital" || contractType === "tie_in"
    let editedCapitalItems: UpdatePendingContractInput["capitalLineItems"]
    if (capitalType && hasCapitalItems && contract) {
      const draftsProblem = capitalItemDraftsProblem(capitalItemDrafts)
      if (draftsProblem) {
        toast.error(draftsProblem)
        return
      }
      const { items, changed } = applyCapitalItemDrafts(
        contract.capitalLineItems,
        contract.contractName,
        capitalItemDrafts,
      )
      if (
        amortizationShape !== "symmetrical" &&
        (changed || contract.amortizationShape === "symmetrical")
      ) {
        const scheduleProblem = pendingCapitalScheduleProblem({
          capitalLineItems: items,
          amortizationShape,
        })
        if (scheduleProblem) {
          toast.error(
            changed
              ? `The per-period capital amounts no longer match the capital values: ${scheduleProblem} ${EDITED_SCHEDULE_REMEDY}`
              : `${STORED_SCHEDULE_PROBLEM_PREFIX} ${scheduleProblem} ${STORED_SCHEDULE_REMEDY}`,
            { duration: 12_000 },
          )
          return
        }
      }
      const stripRows =
        amortizationShape === "symmetrical" &&
        storedCapitalItemsHaveCustomRows(contract.capitalLineItems)
      if (stripRows) {
        editedCapitalItems = withoutCustomRows(items)
      } else if (changed) {
        editedCapitalItems = items
      }
    }
    setSaving(true)
    try {
      const updates: UpdatePendingContractInput = {
        contractName: contractName || undefined,
        contractType: contractType as UpdatePendingContractInput["contractType"],
        effectiveDate: effectiveDate || undefined,
        expirationDate: expirationDate || undefined,
        totalValue: totalValue ? Number(totalValue) : undefined,
        notes: notes || undefined,
        contractNumber: contractNumber || undefined,
        annualValue: annualValue ? Number(annualValue) : undefined,
        autoRenewal,
        terminationNoticeDays: terminationNoticeDays
          ? Number(terminationNoticeDays)
          : undefined,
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
        ...(capitalType && hasCapitalItems
          ? {
              amortizationShape,
              ...(editedCapitalItems ? { capitalLineItems: editedCapitalItems } : {}),
            }
          : {}),
        ...(capitalType && !hasCapitalItems
          ? {
              capitalCost: capitalCost ? Number(capitalCost) : undefined,
              interestRate: interestRate
                ? Number(interestRate) / 100
                : undefined,
              termMonths: termMonths ? Number(termMonths) : undefined,
              downPayment: downPayment ? Number(downPayment) : undefined,
              paymentCadence,
              amortizationShape,
            }
          : {}),
        terms: contractTerms,
        ...tieInReferencePatch(tieInRef, contract?.tieInContractReference ?? ""),
      }
      await updatePendingContract(pendingContractId, updates)
      if (needsResubmit) {
        await resubmitPendingContract(pendingContractId)
      }
      const submitted = submitDraft ? await submitPendingContractDraft(pendingContractId) : null
      await Promise.all(
        [queryKeys.pendingContracts.all, ...VENDOR_SUBMISSION_TOTALS_KEYS].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      if (submitted && !submitted.ok) {
        toast.error(`Draft saved, but not submitted. ${submitted.error}`, { duration: 12_000 })
        return
      }
      if (submitted?.ok && "refreshIncomplete" in submitted.data && submitted.data.refreshIncomplete) {
        toast.warning(
          "The contract was activated, but the facility's rebate figures could not be refreshed. The facility can recompute them.",
          { duration: 12_000 },
        )
      }
      toast.success(
        submitted?.ok
          ? submitted.data.status === "approved"
            ? "Contract created and activated"
            : "Draft submitted for facility review"
          : needsResubmit
            ? "Updated and resubmitted for facility review"
            : isDraft
              ? "Draft saved"
              : "Pending contract updated successfully",
      )
      router.push(isDraft && !submitted ? "/vendor/contracts/pending" : "/vendor/contracts")
    } catch (error) {
      toast.error(clientErrorMessage(error, "Failed to update pending contract"))
    } finally {
      setSaving(false)
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (!contract) {
    return (
      <div className="space-y-6">
        <PageHeader title="Pending Contract Not Found" />
        <p className="text-sm text-muted-foreground">The pending contract could not be found.</p>
      </div>
    )
  }

  const cfg =
    pendingContractStatusConfig[contract.status] ??
    pendingContractStatusConfig.draft

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          isDraft
            ? `Draft: ${contract.contractName}`
            : `Edit Pending Contract: ${contract.contractName}`
        }
        description={
          isDraft
            ? `Only your team can see this draft${contract.facility?.name || contract.facilityName ? `. It will go to ${contract.facility?.name ?? contract.facilityName} when you submit it` : ""}.`
            : isEditable
              ? "Edit and resubmit this contract for review"
              : "This contract cannot be edited in its current status"
        }
        action={
          <div className="flex items-center gap-2">
            <Badge variant={cfg.variant}>{cfg.label}</Badge>
            <Button variant="outline" size="sm" asChild>
              <Link href="/vendor/contracts">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
          </div>
        }
      />

      {!isEditable && (
        <Card className="border-yellow-500/50 bg-yellow-50/50 dark:bg-yellow-950/20">
          <CardContent className="flex items-center gap-3 pt-6">
            <AlertCircle className="size-5 text-yellow-600 dark:text-yellow-400 shrink-0" />
            <p className="text-sm text-yellow-800 dark:text-yellow-200">
              This contract is in <strong>{cfg.label.toLowerCase()}</strong> status and cannot be
              edited. Only draft, revision-requested, or rejected submissions can be modified.
            </p>
          </CardContent>
        </Card>
      )}

      {contract.reviewNotes && (
        <Card className="border-blue-500/50 bg-blue-50/50 dark:bg-blue-950/20">
          <CardContent className="pt-6">
            <p className="text-sm font-medium text-blue-800 dark:text-blue-200 mb-1">
              Reviewer Notes
            </p>
            <p className="text-sm text-blue-700 dark:text-blue-300">{contract.reviewNotes}</p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Contract Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contract Name" required>
              <Input
                value={contractName}
                onChange={(e) => setContractName(e.target.value)}
                placeholder="Contract name"
                disabled={!isEditable}
              />
            </Field>

            <Field label="Contract Type">
              <Select
                value={contractType}
                onValueChange={setContractType}
                disabled={!isEditable}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  {CONTRACT_TYPES.map((ct) => (
                    <SelectItem key={ct.value} value={ct.value}>
                      {ct.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Effective Date">
              <Input
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                disabled={!isEditable}
              />
            </Field>

            <Field label="Expiration Date">
              <Input
                type="date"
                value={expirationDate}
                onChange={(e) => setExpirationDate(e.target.value)}
                disabled={!isEditable}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Total Value ($)">
              <Input
                type="number"
                value={totalValue}
                onChange={(e) => setTotalValue(e.target.value)}
                placeholder="0"
                disabled={!isEditable}
              />
            </Field>
            <Field label="Annual Value ($)">
              <Input
                type="number"
                value={annualValue}
                onChange={(e) => setAnnualValue(e.target.value)}
                placeholder="0"
                disabled={!isEditable}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contract Number">
              <Input
                value={contractNumber}
                onChange={(e) => setContractNumber(e.target.value)}
                placeholder="e.g. STK-2026-001"
                disabled={!isEditable}
              />
            </Field>
            <Field label="GPO Affiliation">
              <Input
                value={gpoAffiliation}
                onChange={(e) => setGpoAffiliation(e.target.value)}
                placeholder="e.g. Vizient, Premier"
                disabled={!isEditable}
              />
            </Field>
          </div>

          {(contractType === "capital" ||
            contractType === "tie_in" ||
            Boolean(contract.tieInContractReference)) && (
            <Field label="Capital contract reference">
              <Input
                aria-label="Capital contract reference"
                value={tieInRef}
                onChange={(e) => setTieInRef(e.target.value)}
                placeholder="e.g., CAP-2024-001"
                disabled={!isEditable}
              />
              <p className="text-xs text-muted-foreground">
                The contract number or id of the capital contract this one pays
                down. Clear it to remove the link.
              </p>
            </Field>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Performance Period">
              <Select
                value={performancePeriod || ""}
                onValueChange={setPerformancePeriod}
                disabled={!isEditable}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="quarterly">Quarterly</SelectItem>
                  <SelectItem value="semi_annual">Semi-Annual</SelectItem>
                  <SelectItem value="annual">Annual</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Rebate Pay Period">
              <Select
                value={rebatePayPeriod || ""}
                onValueChange={setRebatePayPeriod}
                disabled={!isEditable}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="quarterly">Quarterly</SelectItem>
                  <SelectItem value="semi_annual">Semi-Annual</SelectItem>
                  <SelectItem value="annual">Annual</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Termination Notice (days)">
              <Input
                type="number"
                min="0"
                value={terminationNoticeDays}
                onChange={(e) => setTerminationNoticeDays(e.target.value)}
                disabled={!isEditable}
              />
            </Field>
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Auto-Renewal</p>
              <p className="text-xs text-muted-foreground">
                Contract renews automatically at the end of the term unless
                terminated.
              </p>
            </div>
            <Switch
              checked={autoRenewal}
              onCheckedChange={setAutoRenewal}
              disabled={!isEditable}
            />
          </div>

          {hasCapitalItems && contractType !== "capital" && contractType !== "tie_in" && (
            <p
              className="text-xs text-amber-700 dark:text-amber-400"
              data-testid="capital-items-removed-note"
            >
              Saving with this contract type removes the capital items and capital values from
              this submission. Choose Capital or Tie-In to keep them.
            </p>
          )}

          {(contractType === "capital" || contractType === "tie_in") && (
            <div className="space-y-3 rounded-md border bg-muted/30 p-3">
              <div>
                <p className="text-sm font-medium">Capital amortization</p>
                <p className="text-xs text-muted-foreground">
                  Required for capital + tie-in contracts so the facility
                  can render the amortization schedule on approve.
                </p>
              </div>
              {capitalItemDrafts.length > 1 && (
                <div className="space-y-3" data-testid="pending-capital-items">
                  <p className="text-xs text-muted-foreground">
                    This submission has {capitalItemDrafts.length} capital items. Approval
                    creates one capital line per item, so each item is edited on its own.
                    Combined capital cost:{" "}
                    {formatCurrency(
                      capitalItemDrafts.reduce((sum, d) => sum + (Number(d.contractTotal) || 0), 0),
                    )}
                    .
                  </p>
                  {capitalItemDrafts.map((draft) => (
                    <fieldset
                      key={draft.key}
                      className="space-y-3 rounded-md border bg-background p-3"
                      data-testid="pending-capital-item"
                    >
                      <legend className="px-1 text-sm font-medium">{draft.description}</legend>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <PendingCapitalItemFields
                          draft={draft}
                          disabled={!isEditable}
                          onChange={(patch) => patchCapitalItemDraft(draft.key, patch)}
                        />
                      </div>
                    </fieldset>
                  ))}
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                {capitalItemDrafts.length === 1 && (
                  <PendingCapitalItemFields
                    draft={capitalItemDrafts[0]!}
                    disabled={!isEditable}
                    onChange={(patch) => patchCapitalItemDraft(capitalItemDrafts[0]!.key, patch)}
                  />
                )}
                {!hasCapitalItems && (
                  <>
                    <Field label="Capital Cost ($)">
                      <Input
                        type="number"
                        step="0.01"
                        value={capitalCost}
                        onChange={(e) => setCapitalCost(e.target.value)}
                        placeholder="0"
                        disabled={!isEditable}
                      />
                    </Field>
                    <Field label="Interest Rate (%)">
                      <Input
                        type="number"
                        step="0.01"
                        value={interestRate}
                        onChange={(e) => setInterestRate(e.target.value)}
                        placeholder="0"
                        disabled={!isEditable}
                      />
                    </Field>
                    <Field label="Term (months)">
                      <Input
                        type="number"
                        min="0"
                        value={termMonths}
                        onChange={(e) => setTermMonths(e.target.value)}
                        placeholder="60"
                        disabled={!isEditable}
                      />
                    </Field>
                    <Field label="Down Payment ($)">
                      <Input
                        type="number"
                        step="0.01"
                        value={downPayment}
                        onChange={(e) => setDownPayment(e.target.value)}
                        placeholder="0"
                        disabled={!isEditable}
                      />
                    </Field>
                    <Field label="Payment Cadence">
                      <Select
                        value={paymentCadence}
                        onValueChange={(v) =>
                          setPaymentCadence(v as "monthly" | "quarterly" | "semi_annual" | "annual")
                        }
                        disabled={!isEditable}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="monthly">Monthly</SelectItem>
                          <SelectItem value="quarterly">Quarterly</SelectItem>
                          <SelectItem value="semi_annual">Semi-Annual</SelectItem>
                          <SelectItem value="annual">Annual</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </>
                )}
                <Field label="Amortization">
                  <Select
                    value={amortizationShape}
                    onValueChange={(v) =>
                      setAmortizationShape(v as "symmetrical" | "custom")
                    }
                    disabled={!isEditable}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="symmetrical">
                        Symmetrical (PMT)
                      </SelectItem>
                      <SelectItem value="custom">Custom rows</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <PendingCapitalSchedule
                capitalLineItems={contract?.capitalLineItems}
                amortizationShape={amortizationShape}
              />
              {amortizationShape === "symmetrical" &&
                storedCapitalItemsHaveCustomRows(contract?.capitalLineItems) && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    Saving with Symmetrical removes the per-period capital amounts from this
                    submission.
                  </p>
                )}
            </div>
          )}

          <Field label="Notes">
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              placeholder="Additional notes or context..."
              disabled={!isEditable}
            />
          </Field>

        </CardContent>
      </Card>

      {isEditable ? (
        <ContractTermsCard
          contractTerms={contractTerms}
          onContractTermsChange={setContractTerms}
          contractDates={{ effectiveDate, expirationDate }}
        />
      ) : (
        <div className="pointer-events-none opacity-60">
          <ContractTermsCard
            contractTerms={contractTerms}
            onContractTermsChange={setContractTerms}
          />
        </div>
      )}

      {isEditable && (
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant={isDraft ? "outline" : "default"}
            onClick={() => handleSave()}
            disabled={saving || !contractName}
          >
            <Save className="size-4" />{" "}
            {saving
              ? "Saving..."
              : needsResubmit
                ? "Save & Resubmit"
                : isDraft
                  ? "Save draft"
                  : "Save Changes"}
          </Button>
          {isDraft && (
            <Button onClick={() => handleSave(true)} disabled={saving || !contractName}>
              <Send className="size-4" /> Submit for review
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
