import { describe, expect, it } from "vitest"
import {
  buildCustomAmortizationEntries,
  capitalItemsScheduleProblem,
  customScheduleBalanceProblem,
  type CapitalScheduleItemInput,
} from "@/lib/contracts/custom-capital-schedule"
import { pendingCapitalScheduleProblem } from "@/lib/contracts/pending-extract"
import {
  buildSeededCapitalLineItem,
  capitalDraftsScheduleProblem,
} from "@/components/contracts/capital-line-items-editor"
import { buildEquipmentContributionSchedule } from "@/lib/ai/extracted-terms"

const MAKO_INSTALLMENTS = [80029, 100000, 120000, 140000, 160000, 183266]

const rowsOf = (amounts: number[]) =>
  amounts.map((amortizationDue, i) => ({ periodNumber: i + 1, amortizationDue }))

function item(over: Partial<CapitalScheduleItemInput> = {}): CapitalScheduleItemInput {
  return {
    contractTotal: 783295,
    initialSales: 0,
    interestRate: 0,
    paymentCadence: "annual",
    paymentType: "variable",
    customRows: rowsOf(MAKO_INSTALLMENTS),
    ...over,
  }
}

describe("capitalItemsScheduleProblem", () => {
  it("passes a stepped schedule that pays off the financed amount", () => {
    expect(capitalItemsScheduleProblem([item()])).toBeNull()
    expect(
      capitalItemsScheduleProblem([
        item({ contractTotal: 883295, initialSales: 100000 }),
      ]),
    ).toBeNull()
  })

  it("names an unpaid balance", () => {
    const problem = capitalItemsScheduleProblem([
      item({ customRows: rowsOf([...MAKO_INSTALLMENTS.slice(0, 5), 100000]) }),
    ])
    expect(problem).toContain("leave $83,266.00 of the $783,295.00 financed amount unpaid after period 6")
  })

  it("says the interest rate is missing when the amounts total more and no rate is set", () => {
    const problem = capitalItemsScheduleProblem([
      item({ customRows: rowsOf(MAKO_INSTALLMENTS.map((a) => a + 10000)) }),
    ])
    expect(problem).toContain("$60,000.00 more than the $783,295.00 financed amount by period 6")
    expect(problem).toContain("no interest rate is set")
    expect(problem).toContain("If the extra $60,000.00 is interest, enter the interest rate on the capital item")
  })

  it("keeps the plain overpayment wording when a rate is set", () => {
    const problem = capitalItemsScheduleProblem([
      item({ interestRate: 0.01, customRows: rowsOf(MAKO_INSTALLMENTS.map((a) => a + 40000)) }),
    ])
    expect(problem).toContain("more than")
    expect(problem).not.toContain("no interest rate is set")
  })

  it("accepts amounts that include interest once the rate that produced them is entered", () => {
    const withInterest = [530, 515]
    const base = { contractTotal: 1000, paymentCadence: "quarterly" as const, customRows: rowsOf(withInterest) }
    expect(capitalItemsScheduleProblem([item({ ...base, interestRate: 0 })])).toContain("no interest rate is set")
    expect(capitalItemsScheduleProblem([item({ ...base, interestRate: 0.12 })])).toBeNull()
  })

  it("reports a structural problem before the balance", () => {
    expect(
      capitalItemsScheduleProblem([
        item({ customRows: [...rowsOf(MAKO_INSTALLMENTS.slice(0, 5)), { periodNumber: 7, amortizationDue: 183266 }] }),
      ]),
    ).toBe("The schedule skips a period between 1 and 7.")
    expect(
      capitalItemsScheduleProblem([
        item({ customRows: [...rowsOf(MAKO_INSTALLMENTS), { periodNumber: 6, amortizationDue: 1 }] }),
      ]),
    ).toBe("Period 6 is listed twice.")
    expect(capitalItemsScheduleProblem([item({ initialSales: 783295 })])).toContain(
      "need a financed amount above zero",
    )
  })

  it("has nothing to check for an even split, no amounts, or more than one item", () => {
    const bad = rowsOf([1, 2, 3])
    expect(capitalItemsScheduleProblem([])).toBeNull()
    expect(capitalItemsScheduleProblem([item({ paymentType: "fixed", customRows: bad })])).toBeNull()
    expect(capitalItemsScheduleProblem([item({ customRows: [] })])).toBeNull()
    expect(capitalItemsScheduleProblem([item({ customRows: undefined })])).toBeNull()
    expect(capitalItemsScheduleProblem([item({ customRows: bad }), item({ customRows: bad })])).toBeNull()
  })
})

describe("customScheduleBalanceProblem interest wording", () => {
  const entries = buildCustomAmortizationEntries({
    financedPrincipal: 1000,
    annualInterestRate: 0,
    cadence: "annual",
    rows: rowsOf([600, 600]),
  })

  it("mentions interest only when the caller says the rate is zero or missing", () => {
    expect(customScheduleBalanceProblem(entries, 1000)).not.toContain("no interest rate")
    expect(customScheduleBalanceProblem(entries, 1000, { annualInterestRate: 0 })).toContain("no interest rate is set")
    expect(customScheduleBalanceProblem(entries, 1000, { annualInterestRate: null })).toContain(
      "no interest rate is set",
    )
    expect(customScheduleBalanceProblem(entries, 1000, { annualInterestRate: 0.05 })).not.toContain(
      "no interest rate",
    )
  })
})

describe("pendingCapitalScheduleProblem", () => {
  const stored = (amounts: number[], over: Record<string, unknown> = {}) => [
    {
      description: "MAKO",
      contractTotal: 783295,
      initialSales: 0,
      interestRate: 0,
      paymentType: "variable",
      paymentCadence: "annual",
      customRows: rowsOf(amounts),
      ...over,
    },
  ]

  it("checks the one stored item with per-period amounts", () => {
    expect(pendingCapitalScheduleProblem({ capitalLineItems: stored(MAKO_INSTALLMENTS), amortizationShape: "custom" })).toBeNull()
    expect(
      pendingCapitalScheduleProblem({
        capitalLineItems: stored([...MAKO_INSTALLMENTS.slice(0, 5), 100000]),
        amortizationShape: "custom",
      }),
    ).toContain("unpaid after period 6")
    expect(
      pendingCapitalScheduleProblem({ capitalLineItems: stored([...MAKO_INSTALLMENTS.slice(0, 5), 100000]) }),
    ).toContain("unpaid after period 6")
  })

  it("reads amounts stored as strings and refuses amounts that are not numbers", () => {
    const asStrings = stored(MAKO_INSTALLMENTS, {
      contractTotal: "783295",
      customRows: MAKO_INSTALLMENTS.map((a, i) => ({ periodNumber: String(i + 1), amortizationDue: String(a) })),
    })
    expect(pendingCapitalScheduleProblem({ capitalLineItems: asStrings })).toBeNull()
    const junk = stored(MAKO_INSTALLMENTS, { customRows: [{ periodNumber: 1, amortizationDue: "abc" }] })
    expect(pendingCapitalScheduleProblem({ capitalLineItems: junk })).toBe("Period 1 needs an amount of zero or more.")
    expect(pendingCapitalScheduleProblem({ capitalLineItems: stored(MAKO_INSTALLMENTS, { customRows: [null] }) })).toBe(
      "Period numbers start at 1.",
    )
  })

  it("skips a symmetrical shape, a missing list, several items, and items without amounts", () => {
    const short = stored([1, 2])
    expect(pendingCapitalScheduleProblem({ capitalLineItems: short, amortizationShape: "symmetrical" })).toBeNull()
    expect(pendingCapitalScheduleProblem({ capitalLineItems: null })).toBeNull()
    expect(pendingCapitalScheduleProblem({})).toBeNull()
    expect(pendingCapitalScheduleProblem({ capitalLineItems: [...short, ...short] })).toBeNull()
    expect(pendingCapitalScheduleProblem({ capitalLineItems: stored([], { customRows: undefined }) })).toBeNull()
    expect(pendingCapitalScheduleProblem({ capitalLineItems: ["x"] })).toBeNull()
  })
})

describe("an extracted schedule whose total includes interest", () => {
  const term = {
    termName: "Equipment contribution schedule",
    termType: "tie_in_equipment_contribution",
    tiers: MAKO_INSTALLMENTS.map((a, i) => ({
      tierNumber: i + 1,
      tierName: `Year ${i + 1}`,
      rebateType: "equipment_contribution",
      rebateValue: a,
    })),
  }

  it("is flagged on the seeded capital item when no rate was extracted", () => {
    const schedule = buildEquipmentContributionSchedule({ term, paymentCadence: "annual", capitalCost: 700000 })!
    const seeded = buildSeededCapitalLineItem({
      financedTotal: 700000,
      interestRatePercent: null,
      termMonths: schedule.rows.length * 12,
      paymentCadence: schedule.cadence,
      customRows: schedule.rows,
    })
    const problem = capitalDraftsScheduleProblem([seeded])
    expect(problem).toContain("$83,295.00 more than the $700,000.00 financed amount")
    expect(problem).toContain("no interest rate is set")
  })

  it("is not flagged when the schedule totals the equipment cost", () => {
    const schedule = buildEquipmentContributionSchedule({ term, paymentCadence: "annual", capitalCost: 783295 })!
    const seeded = buildSeededCapitalLineItem({
      financedTotal: 783295,
      termMonths: schedule.rows.length * 12,
      paymentCadence: schedule.cadence,
      customRows: schedule.rows,
    })
    expect(capitalDraftsScheduleProblem([seeded])).toBeNull()
  })
})
