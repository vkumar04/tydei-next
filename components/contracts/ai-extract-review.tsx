"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { keyedBy } from "@/lib/utils/keyed-list"
import { useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Info,
  Loader2,
  Pencil,
  Sparkles,
  Upload,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import type { ContractPricingItem } from "@/lib/actions/pricing-files"
import { parsePricingFile } from "@/lib/utils/parse-pricing-file"
import { findContractWarnings, type ContractWarning } from "@/lib/ai/cross-field-warnings"
import { isPartialExtractionWarning } from "@/lib/ai/partial-extraction-warning"
import { isSkippedSectionsWarning } from "@/lib/ai/skipped-sections-warning"

interface AIExtractReviewProps {
  extracted: ExtractedContractData
  confidence: number
  onAccept: (data: ExtractedContractData, pricingItems?: ContractPricingItem[], pricingCategories?: string[]) => void
  lockedVendorName?: string
  reviewWarnings?: ContractWarning[]
  onReadAllPages?: () => void
}

function EditableField({
  field,
  label,
  value,
  multiline,
  editField,
  fieldConfidences,
  onEdit,
  onCommit,
}: {
  field: string
  label: string
  value: string
  multiline?: boolean
  editField: string | null
  fieldConfidences: Record<string, number> | null | undefined
  onEdit: (field: string) => void
  onCommit: (field: string, value: string) => void
}) {
  const isEditing = editField === field
  const fc = fieldConfidences ?? {}
  const confidenceForField = fc[field]
  const dotClass =
    confidenceForField == null
      ? null
      : confidenceForField >= 0.8
        ? "bg-emerald-500"
        : confidenceForField >= 0.5
          ? "bg-amber-500"
          : "bg-red-500"
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
        {label}
        {dotClass ? (
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ${dotClass}`}
            title={`AI confidence: ${(confidenceForField! * 100).toFixed(0)}%`}
          />
        ) : null}
      </p>
      {isEditing ? (
        multiline ? (
          <Textarea
            defaultValue={value}
            rows={4}
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- click-to-edit: focus the field the user just chose to edit
            autoFocus
            onBlur={(e) => onCommit(field, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.metaKey)
                onCommit(field, e.currentTarget.value)
            }}
          />
        ) : (
          <Input
            defaultValue={value}
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- click-to-edit: focus the field the user just chose to edit
            autoFocus
            onBlur={(e) => onCommit(field, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter")
                onCommit(field, e.currentTarget.value)
            }}
          />
        )
      ) : (
        <button
          type="button"
          className="flex items-start gap-1.5 group cursor-pointer text-left"
          onClick={() => onEdit(field)}
          aria-label={`Edit ${label}`}
        >
          <p className="font-semibold text-sm leading-snug">
            {value || "Not detected"}
          </p>
          <Pencil aria-hidden="true" className="h-3 w-3 shrink-0 mt-0.5 opacity-0 group-hover:opacity-60 transition-opacity" />
        </button>
      )}
    </div>
  )
}

export function AIExtractReview({
  extracted,
  confidence,
  onAccept,
  lockedVendorName,
  reviewWarnings,
  onReadAllPages,
}: AIExtractReviewProps) {
  const [data, setData] = useState(() =>
    lockedVendorName
      ? { ...extracted, vendorName: lockedVendorName }
      : extracted,
  )
  const [editField, setEditField] = useState<string | null>(null)
  const [showTerms, setShowTerms] = useState(false)
  const [pricingItems, setPricingItems] = useState<ContractPricingItem[]>([])
  const [pricingFileName, setPricingFileName] = useState<string | null>(null)
  const [pricingCategories, setPricingCategories] = useState<string[]>([])
  const [pricingLoading, setPricingLoading] = useState(false)
  const [pricingError, setPricingError] = useState<string | null>(null)
  const pricingInputRef = useRef<HTMLInputElement>(null)

  async function handlePricingFile(file: File) {
    setPricingLoading(true)
    setPricingError(null)
    try {
      const result = await parsePricingFile(file)
      if (result.needsManualMapping) {
        const found = Object.keys(result.autoMapping).join(", ") || "no recognized columns"
        setPricingError(
          `Could not auto-detect required columns (need a vendor item / catalog ref column and a price column). Found: ${found}. Headers: ${result.rawHeaders.join(", ")}.`,
        )
        return
      }
      if (result.items.length === 0) {
        setPricingError("No valid pricing items found. Check your file format.")
        return
      }
      setPricingItems(result.items)
      setPricingFileName(file.name)
      setPricingCategories(result.categories)
    } catch (err) {
      setPricingError(clientErrorMessage(err, "Failed to parse pricing file"))
    } finally {
      setPricingLoading(false)
    }
  }

  const confidenceLabel =
    confidence >= 0.8 ? "High" : confidence >= 0.5 ? "Medium" : "Low"
  const confidenceColor =
    confidence >= 0.8
      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300"
      : confidence >= 0.5
        ? "bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300"
        : "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300"

  function updateField(field: string, value: string) {
    setData((prev) => ({
      ...prev,
      [field]: field === "totalValue" ? parseFloat(value) || 0 : value,
    }))
    setEditField(null)
  }

  const partialWarnings = (reviewWarnings ?? []).filter(isPartialExtractionWarning)
  const skippedWarnings = (reviewWarnings ?? []).filter(isSkippedSectionsWarning)
  const warnings = useMemo(
    () => [
      ...(reviewWarnings ?? []).filter((w) => !isPartialExtractionWarning(w) && !isSkippedSectionsWarning(w)),
      ...findContractWarnings(data),
    ],
    [data, reviewWarnings],
  )

  const terms = data.terms ?? []

  return (
    <div className="space-y-5 max-h-[65vh] overflow-y-auto pr-1">
      <div className="flex items-center justify-between">
        <Label className="font-medium flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          Extracted Contract Details
        </Label>
        <Badge className={confidenceColor}>
          {confidenceLabel} confidence ({Math.round(confidence * 100)}%)
        </Badge>
      </div>

      {partialWarnings.length > 0 ? (
        <div
          role="alert"
          data-testid="partial-extraction-alert"
          className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 space-y-1.5"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
            <AlertTriangle className="h-4 w-4" />
            Part of this document was not read
          </div>
          {keyedBy(partialWarnings, (w) => w.message).map(({ key, item: w }) => (
            <p key={key} className="text-xs leading-relaxed text-foreground">
              {w.message}
            </p>
          ))}
        </div>
      ) : null}

      {skippedWarnings.length > 0 ? (
        <div
          aria-live="polite"
          data-testid="skipped-sections-alert"
          className="rounded-lg border bg-muted/40 p-3 space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Info className="h-4 w-4 text-muted-foreground" />
            Some pages were not read
          </div>
          {keyedBy(skippedWarnings, (w) => w.message).map(({ key, item: w }) => (
            <p key={key} className="text-xs leading-relaxed text-muted-foreground">
              {w.message}
            </p>
          ))}
          {onReadAllPages ? (
            <Button type="button" size="sm" variant="outline" onClick={onReadAllPages}>
              Read all pages
            </Button>
          ) : null}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            {warnings.length} {warnings.length === 1 ? "thing to review" : "things to review"}
          </div>
          <ul className="space-y-1.5 text-xs">
            {keyedBy(warnings, (w) => `${w.path.join(".")}-${w.message}`).map(({ key, item: w }) => (
              <li key={key} className="flex items-start gap-2">
                {w.severity === "warning" ? (
                  <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0 text-amber-600 dark:text-amber-500" />
                ) : (
                  <Info className="h-3 w-3 mt-0.5 shrink-0 text-muted-foreground" />
                )}
                <span className="text-muted-foreground leading-relaxed">
                  {w.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="p-4 rounded-lg border bg-primary/5">
        <div className="grid gap-4 sm:grid-cols-3">
          <EditableField
            field="contractName"
            editField={editField}
            fieldConfidences={data.fieldConfidences as Record<string, number> | undefined}
            onEdit={setEditField}
            onCommit={updateField}
            label="Contract Name"
            value={data.contractName}
          />
          {lockedVendorName ? (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Vendor</p>
              <p className="text-sm font-medium">{lockedVendorName}</p>
              <p className="text-[11px] text-muted-foreground">
                Locked to your vendor profile.
              </p>
            </div>
          ) : (
            <EditableField
              field="vendorName"
              editField={editField}
              fieldConfidences={data.fieldConfidences as Record<string, number> | undefined}
              onEdit={setEditField}
              onCommit={updateField}
              label="Vendor"
              value={data.vendorName}
            />
          )}
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Contract Type</p>
            <Select
              value={data.contractType}
              onValueChange={(v) =>
                setData((prev) => ({
                  ...prev,
                  contractType: v as ExtractedContractData["contractType"],
                }))
              }
            >
              <SelectTrigger className="h-8 w-auto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="usage">Usage-Based</SelectItem>
                <SelectItem value="pricing_only">Pricing Only</SelectItem>
                <SelectItem value="capital">Capital Equipment</SelectItem>
                <SelectItem value="grouped">GPO/Group</SelectItem>
                <SelectItem value="tie_in">Tie-In</SelectItem>
                <SelectItem value="service">Service</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="p-3 rounded-lg border space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Calendar className="h-3 w-3" /> Effective Date
          </p>
          {editField === "effectiveDate" ? (
            <Input
              type="date"
              defaultValue={data.effectiveDate ?? ""}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- click-to-edit: focus the field the user just chose to edit
              autoFocus
              onBlur={(e) => updateField("effectiveDate", e.target.value)}
            />
          ) : (
            <button
              type="button"
              className="font-medium text-sm cursor-pointer group flex items-center gap-1 text-left"
              onClick={() => setEditField("effectiveDate")}
              aria-label="Edit Effective Date"
            >
              {data.effectiveDate ?? "Not detected"}
              <Pencil aria-hidden="true" className="h-3 w-3 opacity-0 group-hover:opacity-60 transition-opacity" />
            </button>
          )}
        </div>
        <div className="p-3 rounded-lg border space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Calendar className="h-3 w-3" /> Expiration Date
          </p>
          {editField === "expirationDate" ? (
            <Input
              type="date"
              defaultValue={data.expirationDate ?? ""}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- click-to-edit: focus the field the user just chose to edit
              autoFocus
              onBlur={(e) => updateField("expirationDate", e.target.value)}
            />
          ) : (
            <button
              type="button"
              className="font-medium text-sm cursor-pointer group flex items-center gap-1 text-left"
              onClick={() => setEditField("expirationDate")}
              aria-label="Edit Expiration Date"
            >
              {data.expirationDate ?? "Evergreen"}
              <Pencil aria-hidden="true" className="h-3 w-3 opacity-0 group-hover:opacity-60 transition-opacity" />
            </button>
          )}
        </div>
        <div className="p-3 rounded-lg border space-y-1">
          <p className="text-xs text-muted-foreground">Total Value</p>
          {editField === "totalValue" ? (
            <Input
              type="number"
              defaultValue={String(data.totalValue ?? 0)}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- click-to-edit: focus the field the user just chose to edit
              autoFocus
              onBlur={(e) => updateField("totalValue", e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter")
                  updateField("totalValue", e.currentTarget.value)
              }}
            />
          ) : (
            <button
              type="button"
              className="font-medium text-sm cursor-pointer group flex items-center gap-1 text-left"
              onClick={() => setEditField("totalValue")}
              aria-label="Edit Total Value"
            >
              {data.totalValue
                ? `$${data.totalValue.toLocaleString()}`
                : "Not detected"}
              <Pencil aria-hidden="true" className="h-3 w-3 opacity-0 group-hover:opacity-60 transition-opacity" />
            </button>
          )}
        </div>
      </div>

      {data.description && (
        <div className="space-y-1.5">
          <EditableField
            field="description"
            editField={editField}
            fieldConfidences={data.fieldConfidences as Record<string, number> | undefined}
            onEdit={setEditField}
            onCommit={updateField}
            label="Description"
            value={data.description}
            multiline
          />
        </div>
      )}

      <Separator />

      {terms.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label className="font-medium">
              Rebate Terms ({terms.length})
            </Label>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowTerms(!showTerms)}
            >
              {showTerms ? "Collapse" : "Expand All"}
              {showTerms ? (
                <ChevronUp className="ml-1 h-4 w-4" />
              ) : (
                <ChevronDown className="ml-1 h-4 w-4" />
              )}
            </Button>
          </div>

          <div className="space-y-2">
            {keyedBy(terms, (t) => `${t.termName}-${t.termType}`).map(({ key, item: term }) => (
              <div key={key} className="p-3 rounded-lg border bg-card">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold text-sm">{term.termName}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <Badge variant="outline" className="text-xs">
                        {term.termType}
                      </Badge>
                      {(term.tiers?.length ?? 0) > 0 && (
                        <Badge className="bg-primary/10 text-primary text-xs">
                          {term.tiers.length} Tier
                          {term.tiers.length !== 1 ? "s" : ""}
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                {term.hasVariablePayPeriods && (
                  <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Variable Pay Period
                    </div>
                    <p className="mt-1 text-xs text-foreground/90 leading-relaxed">
                      {term.payPeriodDetail || "No details extracted"}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground leading-relaxed">
                      Review this to confirm it matches your payment schedule.
                    </p>
                  </div>
                )}

                {showTerms && (term.tiers?.length ?? 0) > 0 && (
                  <div className="mt-3 pt-3 border-t grid gap-1.5">
                    {keyedBy(term.tiers, (tier) => `tier-${tier.tierNumber}`).map(({ key: tierKey, item: tier }) => (
                      <div
                        key={tierKey}
                        className="flex items-center justify-between p-2 rounded bg-muted/50 text-sm"
                      >
                        <div className="flex items-center gap-3">
                          <span className="font-medium text-muted-foreground">
                            Tier {tier.tierNumber}
                          </span>
                          {tier.spendMin != null && (
                            <span>${(tier.spendMin / 1000).toFixed(0)}K+</span>
                          )}
                        </div>
                        {tier.rebateValue != null && (
                          <Badge variant="secondary">
                            {tier.rebateValue}% rebate
                          </Badge>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <Separator />
      <div className="space-y-3">
        <Label className="font-medium flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4" />
          Link Pricing File
        </Label>
        <p className="text-xs text-muted-foreground">
          Optionally attach a CSV or Excel pricing file to import with the contract.
        </p>

        <input
          ref={pricingInputRef}
          type="file"
          accept=".csv,.xlsx,.xls"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handlePricingFile(file)
            e.target.value = ""
          }}
        />

        {pricingItems.length > 0 ? (
          <div className="p-3 rounded-lg border bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{pricingFileName}</p>
                  <p className="text-xs text-muted-foreground">
                    {pricingItems.length} pricing items loaded
                  </p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0"
                onClick={() => {
                  setPricingItems([])
                  setPricingFileName(null)
                  setPricingCategories([])
                  setPricingError(null)
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{pricingItems.length} items</Badge>
              {pricingCategories.map((cat) => (
                <Badge key={cat} variant="outline" className="text-xs">
                  {cat}
                </Badge>
              ))}
            </div>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={pricingLoading}
            onClick={() => pricingInputRef.current?.click()}
          >
            {pricingLoading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Upload className="mr-2 h-4 w-4" />
            )}
            {pricingLoading ? "Parsing..." : "Upload Pricing File"}
          </Button>
        )}

        {pricingError && (
          <p className="text-xs text-destructive">{pricingError}</p>
        )}
      </div>

      <Button
        className="w-full"
        size="lg"
        onClick={() =>
          onAccept(
            data,
            pricingItems.length > 0 ? pricingItems : undefined,
            pricingCategories.length > 0 ? pricingCategories : undefined,
          )
        }
      >
        <Check className="h-4 w-4" /> Accept & Populate Form
      </Button>
    </div>
  )
}
