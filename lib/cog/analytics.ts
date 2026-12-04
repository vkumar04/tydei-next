export function normalizeVendorKey(raw: string): string {
  return (
    raw
      .toLowerCase()
      .trim()
      .split(/[\s,]+/)[0]
      ?.replace(/[^a-z0-9]/gi, "") ?? ""
  )
}

export interface ContractSplitResult {
  onContractSpend: number
  offContractSpend: number
  totalSpend: number
  compliancePct: number
}

export function contractSpendSplit(
  records: Array<{ totalCost: number; hasContractPricing: boolean }>,
): ContractSplitResult {
  const total = records.reduce((s, r) => s + r.totalCost, 0)
  const onContractSpend = records
    .filter((r) => r.hasContractPricing)
    .reduce((s, r) => s + r.totalCost, 0)
  const offContractSpend = total - onContractSpend
  return {
    onContractSpend,
    offContractSpend,
    totalSpend: total,
    compliancePct: total > 0 ? (onContractSpend / total) * 100 : 0,
  }
}

export function classifySpendTrend(monthlySpend: number[]): {
  changePct: number
  trend: "up" | "down" | "stable"
} {
  if (monthlySpend.length < 6) return { changePct: 0, trend: "stable" }
  const recent = monthlySpend.slice(-3)
  const prior = monthlySpend.slice(-6, -3)
  const recentAvg = recent.reduce((s, v) => s + v, 0) / recent.length
  const priorAvg = prior.reduce((s, v) => s + v, 0) / prior.length
  if (priorAvg <= 0) return { changePct: 0, trend: "stable" }
  const changePct = ((recentAvg - priorAvg) / priorAvg) * 100
  return {
    changePct,
    trend: changePct > 10 ? "up" : changePct < -10 ? "down" : "stable",
  }
}

export interface CompleteMonthWindow {
  start: Date
  endExclusive: Date
  monthKeys: string[]
  partialMonthKey: string
}

export function utcMonthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export function completeMonthWindow(now: Date, months: number): CompleteMonthWindow {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth()
  const start = new Date(Date.UTC(year, month - months, 1))
  const endExclusive = new Date(Date.UTC(year, month, 1))
  const monthKeys: string[] = []
  for (let i = months; i >= 1; i--) {
    monthKeys.push(utcMonthKey(new Date(Date.UTC(year, month - i, 1))))
  }
  return { start, endExclusive, monthKeys, partialMonthKey: utcMonthKey(endExclusive) }
}

export interface CompleteMonthSpendTrend {
  changePct: number
  trend: "up" | "down" | "stable"
  recentMonths: string[]
  priorMonths: string[]
  partialMonthKey: string
}

export function completeMonthSpendTrend(
  monthly: readonly { month: string; spend: number }[],
  now: Date,
): CompleteMonthSpendTrend {
  const window = completeMonthWindow(now, 6)
  const byMonth = new Map<string, number>()
  for (const m of monthly) byMonth.set(m.month, (byMonth.get(m.month) ?? 0) + m.spend)
  const { changePct, trend } = classifySpendTrend(
    window.monthKeys.map((k) => byMonth.get(k) ?? 0),
  )
  return {
    changePct,
    trend,
    recentMonths: window.monthKeys.slice(-3),
    priorMonths: window.monthKeys.slice(0, 3),
    partialMonthKey: window.partialMonthKey,
  }
}
