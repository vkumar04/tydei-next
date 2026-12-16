import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { formatNumber } from "@/lib/formatting"
import { CONTRACT_EXPIRING_WINDOW_DAYS } from "@/lib/contracts/lifecycle-status"
import type { LifecycleDistribution } from "@/lib/reports/lifecycle"

interface DashboardLifecycleCardProps {
  lifecycle: LifecycleDistribution
}

const ROWS: ReadonlyArray<{
  key: keyof LifecycleDistribution
  name: string
  fill: string
}> = [
  { key: "active", name: "Active", fill: "bg-emerald-600 dark:bg-emerald-500" },
  {
    key: "expiring",
    name: `Expiring within ${CONTRACT_EXPIRING_WINDOW_DAYS} days`,
    fill: "bg-amber-500",
  },
  { key: "expired", name: "Expired", fill: "bg-red-600 dark:bg-red-500" },
  { key: "other", name: "Draft or pending", fill: "bg-muted-foreground/60" },
]

export function DashboardLifecycleCard({ lifecycle }: DashboardLifecycleCardProps) {
  const total = ROWS.reduce((sum, row) => sum + lifecycle[row.key], 0)

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Contract Lifecycle</CardTitle>
        <CardDescription>Where each contract stands today</CardDescription>
      </CardHeader>
      <CardContent>
        {total > 0 ? (
          <div className="space-y-6">
            <p className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">
                {formatNumber(total)}
              </span>
              <span className="text-sm text-muted-foreground">
                {total === 1 ? "contract" : "contracts"}
              </span>
            </p>
            <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
              {ROWS.filter((row) => lifecycle[row.key] > 0).map((row) => (
                <span
                  key={row.key}
                  className={row.fill}
                  style={{ flexGrow: lifecycle[row.key] }}
                />
              ))}
            </div>
            <dl className="divide-y text-sm">
              {ROWS.map((row) => (
                <div key={row.key} className="flex items-center gap-2.5 py-3">
                  <span className={cn("size-2 rounded-full", row.fill)} aria-hidden="true" />
                  <dt className="flex-1 text-muted-foreground">{row.name}</dt>
                  <dd className="w-8 text-right font-medium tabular-nums">
                    {formatNumber(lifecycle[row.key])}
                  </dd>
                  <dd className="w-12 text-right tabular-nums text-muted-foreground">
                    {Math.round((lifecycle[row.key] / total) * 100)}%
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <div className="flex h-[280px] flex-col items-center justify-center text-muted-foreground">
            <p className="font-medium">No contracts yet</p>
            <p className="mt-1 text-xs">Add a contract to see where it stands</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
