"use client"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { MultiProcedureRuleForm } from "@/lib/case-costing/multi-procedure-rule"

const FIELDS: {
  key: keyof MultiProcedureRuleForm
  label: string
  placeholder: string
}[] = [
  { key: "primaryPercent", label: "Primary %", placeholder: "100" },
  { key: "secondaryPercent", label: "Secondary %", placeholder: "50" },
  { key: "additionalPercent", label: "Additional %", placeholder: "Same as secondary" },
]

export function MultiProcedureRuleFields({
  idPrefix,
  value,
  onChange,
  disabled = false,
}: {
  idPrefix: string
  value: MultiProcedureRuleForm
  onChange: (next: MultiProcedureRuleForm) => void
  disabled?: boolean
}) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium">Multiple Procedure Rule</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {FIELDS.map((f) => (
          <div key={f.key} className="space-y-1">
            <Label htmlFor={`${idPrefix}-${f.key}`} className="text-xs text-muted-foreground">
              {f.label}
            </Label>
            <Input
              id={`${idPrefix}-${f.key}`}
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step="0.01"
              value={value[f.key]}
              placeholder={f.placeholder}
              onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Leave all three blank when the contract has no rule: a case is then paid its single
        highest-rate procedure. With a rule, a case&apos;s rated procedures are ranked by rate:
        the highest is paid at the primary percent, the next at the secondary percent, and the
        rest at the additional percent.
      </p>
    </fieldset>
  )
}
