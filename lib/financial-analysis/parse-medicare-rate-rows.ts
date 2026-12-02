import { parseMoney } from "@/lib/actions/imports/shared"
import type { MedicareAscRate } from "./medicare-asc-rates"

function pick(
  row: Record<string, string>,
  candidates: string[],
  excludeSubstrings: string[] = [],
): string | undefined {
  const keys = Object.keys(row)
  const allowed = (k: string) => {
    const lower = k.trim().toLowerCase()
    return !excludeSubstrings.some((x) => lower.includes(x))
  }
  for (const cand of candidates) {
    const hit = keys.find((k) => k.trim().toLowerCase() === cand)
    if (hit !== undefined) return row[hit]
  }
  for (const cand of candidates) {
    const hit = keys.find(
      (k) => allowed(k) && k.trim().toLowerCase().includes(cand),
    )
    if (hit !== undefined) return row[hit]
  }
  return undefined
}

const RATE_EXCLUDE = ["%", "percent", "pct", "ratio", "change", "delta", "vs "]

export interface ParsedMedicareRates {
  rates: MedicareAscRate[]
  skipped: number
}

const MAX_RATE = 1_000_000

export function parseMedicareRateRows(
  rows: Record<string, string>[],
): ParsedMedicareRates {
  const byGroup = new Map<string, MedicareAscRate>()
  let skipped = 0

  for (const row of rows) {
    const group = String(
      pick(row, ["procedure group", "group", "procedure", "category", "description"]) ??
        "",
    ).trim()
    if (!group) {
      skipped++
      continue
    }

    const rawRate = pick(
      row,
      [
        "medicare rate",
        "asc rate",
        "payment rate",
        "allowable",
        "rate",
        "amount",
        "payment",
      ],
      RATE_EXCLUDE,
    )
    if (rawRate === undefined || rawRate.trim() === "") {
      skipped++
      continue
    }
    const trimmed = rawRate.trim()
    if (!/\d/.test(trimmed)) {
      skipped++
      continue
    }
    if (trimmed.includes("%")) {
      skipped++
      continue
    }
    const medicareRate = parseMoney(trimmed)
    if (!Number.isFinite(medicareRate) || medicareRate < 0 || medicareRate > MAX_RATE) {
      skipped++
      continue
    }

    const code = String(
      pick(row, ["cpt", "hcpcs", "code", "cpt code", "hcpcs code"]) ?? "",
    ).trim()
    const note = String(pick(row, ["note", "notes", "comment"]) ?? "").trim()

    byGroup.set(group.toLowerCase(), {
      group,
      code: code || "—",
      medicareRate,
      ...(note ? { note } : {}),
    })
  }

  return { rates: [...byGroup.values()], skipped }
}
