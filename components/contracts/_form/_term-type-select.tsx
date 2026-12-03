"use client"

import { supportsRebateMethodChoice } from "@/lib/contracts/rebate-method-support"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { DefinitionTooltip as EnumDefinitionTooltip } from "@/components/contracts/definition-tooltip"
import { TERM_TYPE_DEFINITIONS } from "@/lib/contract-definitions"
import type { TermFormValues } from "@/lib/validators/contract-terms"
import { termTypes, NON_PERCENT_TIER_TERM_TYPES } from "./_term-type-config"

export function getTermTypeChangePatch(
  term: TermFormValues,
  nextType: TermFormValues["termType"],
): Partial<TermFormValues> {
  const baselineForType: TermFormValues["baselineType"] =
    nextType === "volume_rebate" ||
    nextType === "rebate_per_use" ||
    nextType === "capitated_pricing_rebate" ||
    nextType === "capitated_price_reduction"
      ? "volume_based"
      : "spend_based"
  const tiersForNextType =
    NON_PERCENT_TIER_TERM_TYPES.has(nextType)
      ? (term.tiers ?? []).map((t) =>
          t.rebateType === "percent_of_spend"
            ? {
                ...t,
                rebateType: "fixed_rebate" as const,
                rebateValue: 0,
              }
            : t,
        )
      : (term.tiers ?? [])
  const isMarketShareType =
    nextType === "market_share" ||
    nextType === "market_share_price_reduction"
  const appliesToForType =
    isMarketShareType && term.appliesTo === "all_products"
      ? "specific_category"
      : term.appliesTo
  return {
    termType: nextType,
    baselineType: baselineForType,
    appliesTo: appliesToForType,
    rebateMethod: supportsRebateMethodChoice(nextType)
      ? (term.rebateMethod ?? "cumulative")
      : ("cumulative" as const),
    volumeType:
      nextType === "rebate_per_use" ||
      nextType === "capitated_pricing_rebate"
        ? "procedure_code"
        : nextType === "volume_rebate"
          ? term.volumeType ?? "procedure_code"
          : undefined,
    tiers: tiersForNextType,
  }
}

interface TermTypeSelectProps {
  term: TermFormValues
  onUpdate: (updated: Partial<TermFormValues>) => void
}

export function TermTypeSelect({ term, onUpdate }: TermTypeSelectProps) {
  return (
    <div className="space-y-2">
      <Label className="inline-flex items-center">
        Term Type
        {term.termType && TERM_TYPE_DEFINITIONS[term.termType] && (
          <EnumDefinitionTooltip
            definition={TERM_TYPE_DEFINITIONS[term.termType]}
          />
        )}
      </Label>
      <Select
        value={term.termType}
        onValueChange={(v) => {
          const nextType = v as TermFormValues["termType"]
          onUpdate(getTermTypeChangePatch(term, nextType))
        }}
      >
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {termTypes
            .filter(
              (tt) =>
                !(tt as { hidden?: boolean }).hidden ||
                tt.value === term.termType,
            )
            .map((tt) => (
            <SelectItem
              key={tt.value}
              value={tt.value}
              disabled={tt.disabled}
            >
              <div className="flex items-center gap-2">
                <tt.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div>
                  <div>
                    {tt.label}
                    {tt.disabled && (
                      <span className="ml-2 text-[10px] uppercase tracking-wide text-amber-600">
                        Engine pending
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {tt.description}
                    {tt.disabled && " — selectable once the per-type engine ships; for now use Spend Rebate."}
                  </div>
                </div>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
