"use client"

import { Card } from "@/components/ui/card"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import { contractTypeLabel } from "@/lib/reports/labels"

interface ReportContractHeaderProps {
  facilityName: string
  contractId: string
  contractType: string
  effectiveDate: string
  expirationDate: string
  totalValue: number
  margin: number
  dateFrom: string
  dateTo: string
  capitalPaidToDate?: number | null
  capitalRemainingBalance?: number | null
}

interface FieldProps {
  label: string
  value: string
}

function Field({ label, value }: FieldProps) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="text-sm font-semibold">{value}</div>
    </div>
  )
}

export function ReportContractHeader({
  facilityName,
  contractId,
  contractType,
  effectiveDate,
  expirationDate,
  totalValue,
  margin,
  dateFrom,
  dateTo,
  capitalPaidToDate,
  capitalRemainingBalance,
}: ReportContractHeaderProps) {
  return (
    <Card className="mb-6 overflow-hidden p-0">
      <div className="bg-primary px-6 py-4 text-primary-foreground">
        <h3 className="text-lg font-semibold">Contract Performance Details</h3>
        <p className="text-sm text-primary-foreground/80">
          {formatCalendarDate(dateFrom)} to {formatCalendarDate(dateTo)}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 px-6 py-5 sm:grid-cols-3 lg:grid-cols-6">
        <Field label="Facility" value={facilityName} />
        <Field label="Contract Number" value={contractId} />
        <Field label="Contract Type" value={contractTypeLabel(contractType)} />
        <Field
          label="Effective Date"
          value={`${formatCalendarDate(effectiveDate)} to ${formatCalendarDate(expirationDate)}`}
        />
        <Field label="Contract Total" value={formatCurrency(totalValue)} />
        <Field label="Contract Margin" value={formatCurrency(margin)} />
        {capitalRemainingBalance != null && (
          <Field
            label="Capital Balance"
            value={formatCurrency(capitalRemainingBalance)}
          />
        )}
        {capitalPaidToDate != null && (
          <Field label="Paid To Date" value={formatCurrency(capitalPaidToDate)} />
        )}
      </div>
    </Card>
  )
}
