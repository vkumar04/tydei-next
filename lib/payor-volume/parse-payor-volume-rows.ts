export interface PayorQuarter {
  year: number
  quarter: number
  volume: number
}

export interface PayorProcedureGroup {
  group: string
  quarters: PayorQuarter[]
  totalVolume: number
  annualizedVolume: number
}

export interface ParsedPayorVolume {
  groups: PayorProcedureGroup[]
  periods: string[]
  totalAnnualizedVolume: number
}

export interface PayorVolumeDatasetView {
  id: string
  vendorDivisionId?: string | null
  divisionLabel?: string
  canDelete?: boolean
  facilityKey: string
  facilityLabel: string
  connected: boolean
  fileName: string
  periods: string[]
  groups: PayorProcedureGroup[]
  totalAnnualizedVolume: number
  uploadedAt: string | null
}

function pick(
  row: Record<string, string>,
  candidates: string[],
): string | undefined {
  const keys = Object.keys(row)
  for (const cand of candidates) {
    const hit = keys.find((k) => k.trim().toLowerCase() === cand)
    if (hit !== undefined) return row[hit]
  }
  for (const cand of candidates) {
    const hit = keys.find((k) => k.trim().toLowerCase().includes(cand))
    if (hit !== undefined) return row[hit]
  }
  return undefined
}

function toNumber(v: string | undefined): number {
  if (v === undefined) return 0
  const n = Number(v.replace(/[^0-9.-]/g, ""))
  return Number.isFinite(n) ? n : 0
}

export function annualize(quarters: PayorQuarter[]): {
  total: number
  annualized: number
} {
  const total = quarters.reduce((s, q) => s + q.volume, 0)
  const sorted = [...quarters].sort(
    (a, b) => a.year - b.year || a.quarter - b.quarter,
  )
  const lastFour = sorted.slice(-4)
  const sumLastFour = lastFour.reduce((s, q) => s + q.volume, 0)
  const annualized =
    lastFour.length >= 4
      ? sumLastFour
      : Math.round((sumLastFour / (lastFour.length || 1)) * 4)
  return { total, annualized }
}

export function parsePayorVolumeRows(
  rows: Record<string, string>[],
): ParsedPayorVolume {
  const byGroup = new Map<string, Map<string, PayorQuarter>>()
  const periodSet = new Set<string>()

  for (const row of rows) {
    const group = String(
      pick(row, ["procedure group", "group", "procedure", "category"]) ?? "",
    ).trim()
    if (!group) continue

    const year = toNumber(pick(row, ["year", "yr", "fiscal year"]))
    let quarter = toNumber(pick(row, ["quarter", "qtr", "q"]))
    if (!quarter) {
      const qraw = String(pick(row, ["quarter", "qtr", "q", "period"]) ?? "")
        .trim()
        .slice(0, 16)
      const m = /^q?\s?([1-4])$/i.exec(qraw)
      if (m) quarter = Number(m[1])
    }
    const volume = toNumber(
      pick(row, ["volume", "cases", "case volume", "count", "qty"]),
    )
    if (!year || !Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
      continue
    }

    if (!byGroup.has(group)) byGroup.set(group, new Map())
    const qkey = `${year}-Q${quarter}`
    periodSet.add(qkey)
    const gmap = byGroup.get(group)!
    const existing = gmap.get(qkey)
    if (existing) existing.volume += volume
    else gmap.set(qkey, { year, quarter, volume })
  }

  const groups: PayorProcedureGroup[] = Array.from(byGroup.entries()).map(
    ([group, gmap]) => {
      const quarters = Array.from(gmap.values()).sort(
        (a, b) => a.year - b.year || a.quarter - b.quarter,
      )
      const { total, annualized } = annualize(quarters)
      return {
        group,
        quarters,
        totalVolume: total,
        annualizedVolume: annualized,
      }
    },
  )

  groups.sort((a, b) => b.annualizedVolume - a.annualizedVolume)

  const periods = Array.from(periodSet).sort()
  const totalAnnualizedVolume = groups.reduce(
    (s, g) => s + g.annualizedVolume,
    0,
  )

  return { groups, periods, totalAnnualizedVolume }
}

export function getPayorTrend(group: PayorProcedureGroup): {
  changePercent: number
  direction: "up" | "down" | "flat"
} {
  const q = group.quarters
  if (q.length < 2) return { changePercent: 0, direction: "flat" }
  const first = q[0].volume
  const last = q[q.length - 1].volume
  if (first === 0) return { changePercent: 0, direction: "flat" }
  const changePercent = ((last - first) / first) * 100
  return {
    changePercent: Math.round(changePercent * 10) / 10,
    direction: changePercent > 1 ? "up" : changePercent < -1 ? "down" : "flat",
  }
}
