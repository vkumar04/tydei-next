import type { RebateCapitalSplit } from "@/lib/contracts/rebate-capital-filter"
import { formatCurrency } from "@/lib/formatting"

export interface RebateCapitalBreakdownColumn {
  key: string
  label: string
  split: RebateCapitalSplit
}

export interface RebateCapitalBreakdownProps {
  columns: readonly RebateCapitalBreakdownColumn[]
  className?: string
  note?: string
}

const ROWS: ReadonlyArray<{
  key: keyof RebateCapitalSplit
  label: string
  hint: string
}> = [
  {
    key: "cash",
    label: "Cash rebates",
    hint: "Rebates on contracts that pay the facility",
  },
  {
    key: "capitalPaydown",
    label: "Capital paydown",
    hint: "Tie-in and capital contracts: applied to the equipment balance, not paid in cash",
  },
  {
    key: "total",
    label: "Combined total",
    hint: "Cash rebates plus capital paydown",
  },
]

export function RebateCapitalBreakdown({
  columns,
  className,
  note,
}: RebateCapitalBreakdownProps) {
  return (
    <div
      className={`rounded-lg border bg-muted/30 p-4 ${className ?? ""}`}
      data-testid="rebate-capital-breakdown"
    >
      <table className="w-full text-sm">
        <caption className="mb-2 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
          Rebate breakdown
        </caption>
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th scope="col" className="pb-1 text-left font-normal">
              <span className="sr-only">Figure</span>
            </th>
            {columns.map((c) => (
              <th key={c.key} scope="col" className="pb-1 text-right font-normal">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr
              key={row.key}
              className={row.key === "total" ? "border-t font-semibold" : undefined}
            >
              <th scope="row" className="py-1 text-left font-medium" title={row.hint}>
                {row.label}
              </th>
              {columns.map((c) => (
                <td key={c.key} className="py-1 text-right tabular-nums">
                  {formatCurrency(c.split[row.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {note ? (
        <p className="mt-2 text-[11px] text-muted-foreground" data-testid="rebate-capital-breakdown-note">
          {note}
        </p>
      ) : null}
    </div>
  )
}
