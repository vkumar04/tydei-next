import { describe, expect, it } from "vitest"
import {
  PRICE_DISCREPANCY_SUPPRESSED_WHERE,
  cogRowPriceDiscrepancyReason,
} from "@/lib/cog/savings"

type Tri = boolean | null
type Row = {
  savingsAmount: number | null
  savingsSuppressedReason: string | null
  uomMismatch: boolean
}

function and(values: Tri[]): Tri {
  if (values.some((v) => v === false)) return false
  if (values.some((v) => v === null)) return null
  return true
}

function or(values: Tri[]): Tri {
  if (values.some((v) => v === true)) return true
  if (values.some((v) => v === null)) return null
  return false
}

function not(value: Tri): Tri {
  return value === null ? null : !value
}

function fieldFilter(value: unknown, filter: unknown): Tri {
  if (filter === null) return value === null
  if (typeof filter !== "object") {
    return value === null ? null : value === filter
  }
  const parts: Tri[] = []
  for (const [op, operand] of Object.entries(filter as Record<string, unknown>)) {
    if (op === "not" && operand === null) parts.push(value !== null)
    else if (op === "in") {
      parts.push(value === null ? null : (operand as unknown[]).includes(value))
    } else throw new Error(`unsupported operator ${op}`)
  }
  return and(parts)
}

function evaluate(where: Record<string, unknown>, row: Row): Tri {
  const parts: Tri[] = []
  for (const [key, filter] of Object.entries(where)) {
    if (key === "OR") {
      parts.push(or((filter as Record<string, unknown>[]).map((w) => evaluate(w, row))))
    } else if (key === "AND") {
      parts.push(and((filter as Record<string, unknown>[]).map((w) => evaluate(w, row))))
    } else if (key === "NOT") {
      parts.push(not(evaluate(filter as Record<string, unknown>, row)))
    } else {
      parts.push(fieldFilter(row[key as keyof Row], filter))
    }
  }
  return and(parts)
}

const rows: Row[] = []
for (const savingsAmount of [null, 0, -40, 25]) {
  for (const savingsSuppressedReason of [null, "uom_mismatch", "exceeds_spend", "legacy_unknown", ""]) {
    for (const uomMismatch of [false, true]) {
      rows.push({ savingsAmount, savingsSuppressedReason, uomMismatch })
    }
  }
}

describe("PRICE_DISCREPANCY_SUPPRESSED_WHERE mirrors cogRowPriceDiscrepancyReason", () => {
  it.each(rows)("agrees on %o", (row) => {
    const held = evaluate(PRICE_DISCREPANCY_SUPPRESSED_WHERE, row)
    expect(held).toBe(cogRowPriceDiscrepancyReason(row) !== null)
  })

  it("never evaluates to NULL, so NOT(held) keeps every priced row", () => {
    for (const row of rows) {
      const priced = evaluate({ NOT: PRICE_DISCREPANCY_SUPPRESSED_WHERE }, row)
      expect(priced).not.toBeNull()
    }
  })

  it("treats an unknown stored reason as priced on both sides", () => {
    const row = { savingsAmount: null, savingsSuppressedReason: "legacy_unknown", uomMismatch: false }
    expect(cogRowPriceDiscrepancyReason(row)).toBeNull()
    expect(evaluate(PRICE_DISCREPANCY_SUPPRESSED_WHERE, row)).toBe(false)
  })
})
