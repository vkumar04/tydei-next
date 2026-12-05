import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  amortizationCardFigures,
  emptyCapitalScheduleResult,
} from "@/lib/contracts/capital-schedule-types"

describe("amortizationCardFigures", () => {
  const base = {
    ...emptyCapitalScheduleResult("tie_in"),
    hasSchedule: true,
    capitalCost: 50_000,
    financedPrincipal: 50_000,
    rebateAppliedToCapital: 60_000,
    paymentsAppliedToCapital: 5_000,
    paidToDate: 65_000,
    remainingBalance: 0,
    projectedEndOfTermBalance: 0,
  }

  it("shows a linked tie-in's own balance without the rebates that pay down the capital contract", () => {
    const figures = amortizationCardFigures({
      ...base,
      linkedCapitalContract: { id: "cap-1", name: "STK-2024-CAP" },
    })
    expect(figures.rebateAppliedToCapital).toBeNull()
    expect(figures.projectedEndOfTermBalance).toBeNull()
    expect(figures.paidToDate).toBe(5_000)
    expect(figures.remainingBalance).toBe(45_000)
    expect(figures.balanceDue).toBe(45_000)
  })

  it("keeps every figure for a tie-in that is not linked", () => {
    const figures = amortizationCardFigures(base)
    expect(figures.rebateAppliedToCapital).toBe(60_000)
    expect(figures.paidToDate).toBe(65_000)
    expect(figures.remainingBalance).toBe(0)
    expect(figures.balanceDue).toBe(0)
    expect(figures.projectedEndOfTermBalance).toBe(0)
  })
})

describe("every capital balance surface reads the card figures", () => {
  const source = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")

  it("routes the facility and vendor reports and the card's no-schedule branch through amortizationCardFigures", () => {
    for (const rel of [
      "lib/actions/reports.ts",
      "lib/actions/vendor-reports/report-data.ts",
      "components/contracts/contract-amortization-card.tsx",
    ]) {
      expect(source(rel)).toMatch(/amortizationCardFigures\(/)
    }
    expect(source("components/contracts/contract-amortization-card.tsx")).toMatch(
      /const noScheduleFigures = amortizationCardFigures\(data\)/,
    )
    expect(source("lib/actions/vendor-reports/report-data.ts")).toMatch(
      /primaryContractOwnershipWhereVendor\(\s*contract\.tieInCapitalContractId/,
    )
  })
})
