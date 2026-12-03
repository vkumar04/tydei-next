import { TrendingUp, TrendingDown, Minus } from "lucide-react"

export function TrendIcon({ trend }: { trend: "up" | "down" | "flat" | null }) {
  if (trend === "up") {
    return (
      <TrendingUp
        className="h-4 w-4 text-green-600 dark:text-green-400"
        aria-label="Share up vs prior period"
      />
    )
  }
  if (trend === "down") {
    return (
      <TrendingDown
        className="h-4 w-4 text-red-600 dark:text-red-400"
        aria-label="Share down vs prior period"
      />
    )
  }
  if (trend === "flat") {
    return <Minus className="h-4 w-4 text-muted-foreground" aria-label="Share unchanged vs prior period" />
  }
  return <span className="text-muted-foreground" aria-label="No prior period">—</span>
}
