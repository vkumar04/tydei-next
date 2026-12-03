import { Field } from "@/components/shared/forms/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type {
  PendingCapitalCadence,
  PendingCapitalItemDraft,
} from "@/lib/contracts/pending-capital-items"

export function PendingCapitalItemFields({
  draft,
  disabled,
  onChange,
}: {
  draft: PendingCapitalItemDraft
  disabled: boolean
  onChange: (patch: Partial<PendingCapitalItemDraft>) => void
}) {
  return (
    <>
      <Field label="Capital Cost ($)">
        <Input
          aria-label="Capital Cost ($)"
          type="number"
          step="0.01"
          min="0"
          value={draft.contractTotal}
          onChange={(e) => onChange({ contractTotal: e.target.value })}
          placeholder="0"
          disabled={disabled}
        />
      </Field>
      <Field label="Interest Rate (%)">
        <Input
          aria-label="Interest Rate (%)"
          type="number"
          step="0.01"
          min="0"
          max="100"
          value={draft.interestRatePercent}
          onChange={(e) => onChange({ interestRatePercent: e.target.value })}
          placeholder="0"
          disabled={disabled}
        />
      </Field>
      <Field label="Term (months)">
        <Input
          aria-label="Term (months)"
          type="number"
          min="0"
          step="1"
          value={draft.termMonths}
          onChange={(e) => onChange({ termMonths: e.target.value })}
          placeholder="60"
          disabled={disabled}
        />
      </Field>
      <Field label="Down Payment ($)">
        <Input
          aria-label="Down Payment ($)"
          type="number"
          step="0.01"
          min="0"
          value={draft.initialSales}
          onChange={(e) => onChange({ initialSales: e.target.value })}
          placeholder="0"
          disabled={disabled}
        />
      </Field>
      <Field label="Payment Cadence">
        <Select
          value={draft.paymentCadence}
          onValueChange={(v) => onChange({ paymentCadence: v as PendingCapitalCadence })}
          disabled={disabled}
        >
          <SelectTrigger aria-label="Payment Cadence">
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
  )
}
