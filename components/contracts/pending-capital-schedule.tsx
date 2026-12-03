import { extractPendingCustomSchedule } from "@/lib/contracts/pending-extract"
import { formatCurrency } from "@/lib/formatting"

export function PendingCapitalSchedule({
  capitalLineItems,
  amortizationShape,
}: {
  capitalLineItems: unknown
  amortizationShape: string | null | undefined
}) {
  const rows =
    amortizationShape === "symmetrical"
      ? []
      : extractPendingCustomSchedule(
          capitalLineItems as Parameters<typeof extractPendingCustomSchedule>[0],
        )
  if (rows.length === 0) return null
  const total = rows.reduce((s, r) => s + r.amortizationDue, 0)
  return (
    <div className="rounded-md border p-3" data-testid="pending-capital-schedule">
      <p className="text-sm font-medium">
        Per-period capital amounts ({rows.length} periods, {formatCurrency(total)} total)
      </p>
      <p className="text-xs text-muted-foreground">
        This contract carries a stepped capital schedule. These amounts are saved as written,
        not as an even split.
      </p>
      <ol className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-xs tabular-nums sm:grid-cols-3">
        {rows.map((r) => (
          <li key={r.periodNumber} className="flex justify-between">
            <span className="text-muted-foreground">Period {r.periodNumber}</span>
            <span>{formatCurrency(r.amortizationDue)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
