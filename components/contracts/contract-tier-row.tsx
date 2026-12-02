"use client"

import { useId } from "react"
import { HelpCircle, Trash2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { TierInput } from "@/lib/validators/contract-terms"
import {
  fromDisplayRebateValue,
  isPercentRebateType,
  toDisplayRebateValue,
} from "@/lib/contracts/rebate-value-normalize"
import { NON_PERCENT_TIER_TERM_TYPES } from "./_form/_term-type-config"

interface ContractTierRowProps {
  tier: TierInput
  index: number
  onChange: (tier: TierInput) => void
  onRemove: () => void
  termType?: string
}

const COUNT_THRESHOLD_TERMS = new Set([
  "volume_rebate",
  "rebate_per_use",
  "capitated_pricing_rebate",
  "po_rebate",
  "payment_rebate",
])
function usesCountThreshold(termType: string | undefined): boolean {
  return termType != null && COUNT_THRESHOLD_TERMS.has(termType)
}

function thresholdLabels(termType: string | undefined): { min: string; max: string | null; suffix?: string } {
  switch (termType) {
    case "volume_rebate":
    case "rebate_per_use":
    case "capitated_pricing_rebate":
      return { min: "Min Occurrences", max: "Max Occurrences" }
    case "po_rebate":
      return { min: "Min PO Count", max: "Max PO Count" }
    case "payment_rebate":
      return { min: "Min Invoices", max: "Max Invoices" }
    case "compliance_rebate":
    case "market_share":
      return { min: "Threshold % Achieved", max: null, suffix: "%" }
    case "fixed_fee":
      return { min: "Threshold", max: "Cap" }
    default:
      return { min: "Spend Min", max: "Spend Max" }
  }
}

const rebateTypes = [
  { value: "percent_of_spend", label: "% of Spend" },
  { value: "fixed_rebate", label: "Fixed Rebate" },
  { value: "fixed_rebate_per_unit", label: "Fixed / Unit" },
  { value: "per_procedure_rebate", label: "Per Procedure" },
] as const

const dollarOnlyRebateTypes = rebateTypes.filter(
  (rt) => rt.value !== "percent_of_spend",
)
function rebateTypesForTerm(
  termType: string | undefined,
  currentRebateType?: TierInput["rebateType"],
): readonly { value: TierInput["rebateType"]; label: string }[] {
  if (termType === "price_reduction") {
    return [{ value: "percent_of_spend", label: "% off contract price" }]
  }
  if (termType && NON_PERCENT_TIER_TERM_TYPES.has(termType)) {
    if (currentRebateType === "percent_of_spend") {
      return [
        ...dollarOnlyRebateTypes,
        { value: "percent_of_spend", label: "% of Spend (legacy — switch to a dollar type)" },
      ]
    }
    return dollarOnlyRebateTypes
  }
  if (termType === "volume_rebate") {
    return [
      { value: "fixed_rebate_per_unit", label: "$ per Unit (qty × rate)" },
      { value: "percent_of_spend", label: "% of Spend" },
      { value: "per_procedure_rebate", label: "$ per Procedure (CPT mode)" },
      { value: "fixed_rebate", label: "Flat $ per Period" },
    ]
  }
  return rebateTypes
}

export function ContractTierRow({
  tier,
  index,
  onChange,
  onRemove,
  termType,
}: ContractTierRowProps) {
  const isPercent = isPercentRebateType(tier.rebateType)
  const labels = thresholdLabels(termType)
  const isCountThreshold = usesCountThreshold(termType)
  const fieldId = useId()

  const displayValue = toDisplayRebateValue(tier.rebateType, tier.rebateValue)

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
      <span className="flex h-9 items-center text-xs font-medium text-muted-foreground">
        Tier {index + 1}
      </span>

      <div className="space-y-1">
        <label htmlFor={`${fieldId}-label`} className="text-xs text-muted-foreground">Label (optional)</label>
        <Input
          id={`${fieldId}-label`}
          className="w-28"
          placeholder="Bronze"
          value={tier.tierName ?? ""}
          onChange={(e) =>
            onChange({
              ...tier,
              tierName: e.target.value || null,
            })
          }
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs text-muted-foreground">{labels.min}</label>
        <div className="relative">
          <Input
            type="number"
            className={labels.suffix ? "w-28 pr-7" : "w-28"}
            value={
              isCountThreshold
                ? (tier.volumeMin ?? tier.spendMin ?? 0)
                : tier.spendMin
            }
            onChange={(e) =>
              onChange(
                isCountThreshold
                  ? { ...tier, volumeMin: Math.round(Number(e.target.value)), spendMin: 0 }
                  : { ...tier, spendMin: Number(e.target.value) },
              )
            }
          />
          {labels.suffix && (
            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              {labels.suffix}
            </span>
          )}
        </div>
      </div>

      {labels.max && (
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground">{labels.max}</label>
          <div className="relative">
            <Input
              type="number"
              className={labels.suffix ? "w-28 pr-7" : "w-28"}
              value={
                isCountThreshold
                  ? (tier.volumeMax ?? tier.spendMax ?? "")
                  : (tier.spendMax ?? "")
              }
              onChange={(e) =>
                onChange(
                  isCountThreshold
                    ? {
                        ...tier,
                        volumeMax: e.target.value
                          ? Math.round(Number(e.target.value))
                          : undefined,
                        spendMax: undefined,
                      }
                    : {
                        ...tier,
                        spendMax: e.target.value ? Number(e.target.value) : undefined,
                      },
                )
              }
            />
            {labels.suffix && (
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                {labels.suffix}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor={`${fieldId}-rebate-type`} className="text-xs text-muted-foreground">Rebate Type</label>
        <Select
          value={tier.rebateType}
          onValueChange={(v) => {
            const nextType = v as TierInput["rebateType"]
            const nextStoredValue = fromDisplayRebateValue(
              nextType,
              toDisplayRebateValue(tier.rebateType, tier.rebateValue),
            )
            onChange({
              ...tier,
              rebateType: nextType,
              rebateValue: nextStoredValue,
            })
          }}
        >
          <SelectTrigger id={`${fieldId}-rebate-type`} className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {rebateTypesForTerm(termType, tier.rebateType).map((rt) => (
              <SelectItem key={rt.value} value={rt.value}>
                {rt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <label className="text-xs text-muted-foreground flex items-center gap-1">
          {isPercent ? "Rebate %" : "Rebate $"}
          {isPercent && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex cursor-help items-center">
                    <HelpCircle
                      className="h-3 w-3 text-muted-foreground"
                      aria-label="Enter as a percent"
                    />
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-[220px] p-2 text-xs">
                  Enter as a percent (e.g. 2 = 2%).
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </label>
        <div className="relative w-28">
          <Input
            type="number"
            step={isPercent ? "0.1" : "0.01"}
            min="0"
            max={isPercent ? "100" : undefined}
            className={isPercent ? "pr-6" : undefined}
            value={displayValue}
            onChange={(e) => {
              const raw = Number(e.target.value)
              onChange({
                ...tier,
                rebateValue: fromDisplayRebateValue(tier.rebateType, raw),
              })
            }}
          />
          {isPercent && (
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              %
            </span>
          )}
        </div>
        {isPercent && displayValue > 100 && (
          <p className="text-xs text-destructive">
            Stored value is {displayValue.toFixed(0)}% — likely a legacy/AI
            entry meant as flat dollars. Switch Rebate Type or re-enter as
            a true percent (≤ 100%).
          </p>
        )}
      </div>

      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={onRemove}
        className="text-destructive"
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  )
}
