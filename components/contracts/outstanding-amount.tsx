import { formatCurrency } from "@/lib/formatting"
import { presentOutstanding } from "@/lib/contracts/rebate-outstanding"

export function OutstandingAmount({
  amount,
  dueClassName,
}: {
  amount: number
  dueClassName?: string
}) {
  const view = presentOutstanding(amount)
  if (view.kind === "credit") {
    return (
      <span className="inline-flex flex-col items-end">
        <span>{formatCurrency(view.magnitude)}</span>
        <span className="text-xs text-muted-foreground">{view.label}</span>
      </span>
    )
  }
  return (
    <span className={view.kind === "due" ? dueClassName : "text-muted-foreground"}>
      {formatCurrency(view.magnitude)}
    </span>
  )
}
