import { Card, CardContent } from "@/components/ui/card"

interface StatCardProps {
  label: string
  value: string
  accent?: string
  variant?: "card" | "muted"
}

export function StatCard({
  label,
  value,
  accent,
  variant = "card",
}: StatCardProps) {
  if (variant === "muted") {
    return (
      <div className="rounded-lg border bg-muted/50 p-3">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`text-lg font-semibold tabular-nums ${accent ?? ""}`}>{value}</p>
      </div>
    )
  }
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className={`text-2xl font-semibold tabular-nums ${accent ?? ""}`}>{value}</p>
      </CardContent>
    </Card>
  )
}
