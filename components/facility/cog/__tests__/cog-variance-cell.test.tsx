import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { ReactElement } from "react"
import { getCOGColumns, cogVarianceSortValue } from "@/components/facility/cog/cog-columns"

const noop = () => {}

function varianceCell(row: Record<string, unknown>): string {
  const col = getCOGColumns({ onDelete: noop, onEdit: noop }).find((c) => c.id === "variance")!
  const cell = col.cell as (ctx: { row: { original: unknown } }) => ReactElement
  return renderToStaticMarkup(cell({ row: { original: row } }))
}

const base = {
  variancePercent: 9999.99,
  savingsAmount: null,
  savingsSuppressedReason: null,
  uomMismatch: false,
}

describe("COG Variance cell — unit mismatch and exceeds spend", () => {
  it("shows 'Unit mismatch' in a neutral style, with no percent", () => {
    const html = varianceCell({ ...base, savingsSuppressedReason: "uom_mismatch", uomMismatch: true })
    expect(html).toContain("Unit mismatch")
    expect(html).not.toContain("%")
    expect(html).not.toContain("text-red")
    expect(html).toContain("text-muted-foreground")
  })

  it("shows 'Exceeds spend' the same way", () => {
    const html = varianceCell({ ...base, variancePercent: 140, savingsSuppressedReason: "exceeds_spend" })
    expect(html).toContain("Exceeds spend")
    expect(html).not.toContain("%")
  })

  it("still prints a real variance", () => {
    const html = varianceCell({ ...base, variancePercent: 12.5, savingsAmount: -25 })
    expect(html).toContain("+12.5%")
    expect(html).toContain("text-red")
  })

  it("sorts suppressed and empty variances after real ones", () => {
    expect(cogVarianceSortValue({ ...base, uomMismatch: true })).toBeUndefined()
    expect(cogVarianceSortValue({ ...base, variancePercent: null, savingsAmount: 0 })).toBeUndefined()
    expect(cogVarianceSortValue({ ...base, savingsAmount: -1, variancePercent: 4 })).toBe(4)
    const col = getCOGColumns({ onDelete: noop, onEdit: noop }).find((c) => c.id === "variance")!
    expect((col as { sortUndefined?: string }).sortUndefined).toBe("last")
  })
})
