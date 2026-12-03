import { describe, expect, it } from "vitest"
import {
  applyCapitalItemDrafts,
  capitalColumnConflicts,
  capitalColumnsFromItems,
  capitalItemDraftsFromStored,
  capitalItemDraftsProblem,
  readStoredCapitalItems,
} from "@/lib/contracts/pending-capital-items"
import { buildCapitalLineItemsFromPending } from "@/lib/contracts/pending-extract"

const STORED = [
  {
    description: "MAKO",
    contractTotal: 783295,
    initialSales: 0,
    interestRate: 0.0525,
    termMonths: 72,
    paymentType: "variable",
    paymentCadence: "annual",
    customRows: [{ periodNumber: 1, amortizationDue: 80029 }],
  },
  { description: "", contractTotal: "1200.50", paymentCadence: "weekly" },
]

describe("pending capital items", () => {
  it("reads stored items the way approval does", () => {
    const read = readStoredCapitalItems(STORED, "Fallback")
    const approved = buildCapitalLineItemsFromPending({
      contractName: "Fallback",
      capitalLineItems: STORED,
      capitalCost: null,
      downPayment: null,
      interestRate: null,
      termMonths: null,
      paymentCadence: null,
      amortizationShape: null,
    })
    expect(approved).toHaveLength(2)
    for (const [i, a] of approved.entries()) {
      expect(read[i]).toMatchObject({ ...a, paymentType: read[i]!.paymentType })
    }
    expect(approved.map((a) => a.paymentType)).toEqual(["fixed", "fixed"])
    expect(read[1]).toMatchObject({
      description: "Fallback",
      contractTotal: 1200.5,
      initialSales: 0,
      interestRate: 0,
      termMonths: 60,
      paymentType: "fixed",
      paymentCadence: "monthly",
    })
    expect(read[1]).not.toHaveProperty("customRows")
  })

  it("leaves untouched items exactly as stored and reports no change", () => {
    const drafts = capitalItemDraftsFromStored(STORED, "Fallback")
    expect(drafts[0]).toMatchObject({ interestRatePercent: "5.25", contractTotal: "783295", termMonths: "72" })
    const same = applyCapitalItemDrafts(STORED, "Fallback", drafts)
    expect(same.changed).toBe(false)
    expect(same.items).toEqual(readStoredCapitalItems(STORED, "Fallback"))
  })

  it("writes an edited draft into its own item and keeps the per-period rows", () => {
    const drafts = capitalItemDraftsFromStored(STORED, "Fallback")
    drafts[0] = { ...drafts[0]!, interestRatePercent: "5", initialSales: "", paymentCadence: "quarterly" }
    const { items, changed } = applyCapitalItemDrafts(STORED, "Fallback", drafts)
    expect(changed).toBe(true)
    expect(items[0]).toMatchObject({
      interestRate: 0.05,
      initialSales: 0,
      paymentCadence: "quarterly",
      paymentType: "variable",
      customRows: [{ periodNumber: 1, amortizationDue: 80029 }],
    })
    expect(items[1]).toEqual(readStoredCapitalItems(STORED, "Fallback")[1])
  })

  it("names the item and field of an unusable draft", () => {
    const drafts = capitalItemDraftsFromStored(STORED, "Fallback")
    expect(capitalItemDraftsProblem(drafts)).toBeNull()
    expect(capitalItemDraftsProblem([{ ...drafts[0]!, contractTotal: "" }])).toBe(
      "Capital Cost needs an amount of zero or more.",
    )
    expect(capitalItemDraftsProblem([drafts[0]!, { ...drafts[1]!, interestRatePercent: "120" }])).toBe(
      "Fallback: Interest Rate must be between 0 and 100 percent.",
    )
    expect(capitalItemDraftsProblem([{ ...drafts[0]!, termMonths: "12.5" }])).toBe(
      "Term needs a whole number of months.",
    )
  })

  it("derives the top-level columns and flags values that disagree with them", () => {
    expect(capitalColumnsFromItems([])).toBeNull()
    const columns = capitalColumnsFromItems(readStoredCapitalItems(STORED, "Fallback"))!
    expect(columns).toEqual({
      capitalCost: 784495.5,
      downPayment: 0,
      interestRate: null,
      termMonths: null,
      paymentCadence: null,
    })
    expect(capitalColumnConflicts(columns, { capitalCost: 784495.5, downPayment: 0 })).toEqual([])
    expect(
      capitalColumnConflicts(columns, {
        capitalCost: 1,
        interestRate: 0.0525,
        termMonths: 72,
        paymentCadence: "annual",
      }),
    ).toEqual(["Capital Cost", "Interest Rate", "Term", "Payment Cadence"])
    const shared = capitalColumnsFromItems(readStoredCapitalItems([STORED[0], STORED[0]], "Fallback"))!
    expect(shared).toMatchObject({ interestRate: 0.0525, termMonths: 72, paymentCadence: "annual" })
    expect(capitalColumnConflicts(shared, { paymentCadence: "annual", interestRate: 0.0525 })).toEqual([])
  })
})
