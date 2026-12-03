import { pendingApprovalCapital } from "@/lib/contracts/pending-extract"
import { formatCurrency } from "@/lib/formatting"

type PendingCapitalSource = Parameters<typeof pendingApprovalCapital>[0]

const CADENCE_LABELS = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  semi_annual: "Semi-annual",
  annual: "Annual",
} as const

function ratePercent(rate: number): string {
  return `${(rate * 100).toFixed(2)}%`
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  )
}

export function PendingCapitalDetails({ pending }: { pending: PendingCapitalSource }) {
  const capital = pendingApprovalCapital(pending)
  if (capital.source === "none") return null
  const amortization =
    capital.amortization === "custom" ? "Custom (per-period amounts)" : "Symmetrical"
  const single = capital.items.length === 1 ? capital.items[0] : undefined

  if (single) {
    return (
      <div className="space-y-3" data-testid="pending-capital-details">
        <Row label="Capital cost" value={formatCurrency(single.contractTotal)} />
        <Row label="Interest rate" value={ratePercent(single.interestRate)} />
        <Row label="Term" value={`${single.termMonths} months`} />
        <Row label="Down payment" value={formatCurrency(single.initialSales)} />
        <Row label="Payment cadence" value={CADENCE_LABELS[single.paymentCadence]} />
        <Row label="Amortization" value={amortization} />
      </div>
    )
  }

  return (
    <div className="space-y-3" data-testid="pending-capital-details">
      <Row
        label={`Capital cost (${capital.items.length} items)`}
        value={formatCurrency(capital.contractTotal)}
      />
      <Row label="Down payment (all items)" value={formatCurrency(capital.initialSales)} />
      <Row label="Amortization" value={amortization} />
      <ul className="space-y-2">
        {capital.items.map((item) => (
          <li
            key={item.key}
            className="rounded-md border p-3"
            data-testid="pending-capital-item"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium">
                {item.description}
                {item.itemNumber ? ` · ${item.itemNumber}` : ""}
              </span>
              <span className="tabular-nums">{formatCurrency(item.contractTotal)}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
              {ratePercent(item.interestRate)} interest · {item.termMonths} months ·{" "}
              {CADENCE_LABELS[item.paymentCadence]} · {formatCurrency(item.initialSales)} down
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
