import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { PendingCapitalDetails } from "@/components/contracts/pending-capital-details"
import { buildCapitalLineItemsFromPending } from "@/lib/contracts/pending-extract"

function pending(over: Record<string, unknown> = {}) {
  return {
    contractName: "MAKO Flex Financial",
    capitalLineItems: null,
    capitalCost: null,
    downPayment: null,
    interestRate: null,
    termMonths: null,
    paymentCadence: null,
    amortizationShape: null,
    ...over,
  } as Parameters<typeof PendingCapitalDetails>[0]["pending"]
}

function item(over: Record<string, unknown> = {}) {
  return {
    description: "MAKO",
    contractTotal: 500000,
    initialSales: 50000,
    interestRate: 0.05,
    termMonths: 48,
    paymentType: "fixed",
    paymentCadence: "quarterly",
    ...over,
  }
}

function text(html: string): string {
  return html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "|")
}

describe("PendingCapitalDetails", () => {
  it("shows the stored item's values, not the top-level columns, when they disagree", () => {
    const row = pending({
      capitalCost: "900000",
      downPayment: "1",
      interestRate: "0.09",
      termMonths: 12,
      paymentCadence: "annual",
      amortizationShape: "symmetrical",
      capitalLineItems: [item()],
    })
    const out = text(renderToStaticMarkup(<PendingCapitalDetails pending={row} />))
    expect(out).toContain("Capital cost||$500,000")
    expect(out).toContain("Interest rate||5.00%")
    expect(out).toContain("Term||48 months")
    expect(out).toContain("Down payment||$50,000")
    expect(out).toContain("Payment cadence||Quarterly")
    expect(out).toContain("Amortization||Symmetrical")
    expect(out).not.toContain("9.00%")
    expect(out).not.toContain("900,000")
    const approved = buildCapitalLineItemsFromPending(row)[0]!
    expect(approved).toMatchObject({
      contractTotal: 500000,
      initialSales: 50000,
      interestRate: 0.05,
      termMonths: 48,
      paymentCadence: "quarterly",
    })
  })

  it("lists every item of a multi-item submission with its own rate and term", () => {
    const row = pending({
      capitalCost: "500000",
      interestRate: "0",
      capitalLineItems: [
        item(),
        item({ description: "Tower", itemNumber: "TW-9", contractTotal: 300000, initialSales: 0, interestRate: 0.0425, termMonths: 36, paymentCadence: "monthly" }),
      ],
    })
    const html = renderToStaticMarkup(<PendingCapitalDetails pending={row} />)
    const out = text(html)
    expect(html.match(/data-testid="pending-capital-item"/g)).toHaveLength(2)
    expect(out).toContain("Capital cost (2 items)||$800,000")
    expect(out).toContain("Down payment (all items)||$50,000")
    expect(out).toContain("5.00% interest · 48 months · Quarterly · $50,000 down")
    expect(out).toContain("Tower · TW-9")
    expect(out).toContain("4.25% interest · 36 months · Monthly · $0 down")
  })

  it("falls back to the top-level columns only when no items are stored", () => {
    const row = pending({
      capitalCost: "120000",
      downPayment: "20000",
      interestRate: "0.05",
      termMonths: 48,
      paymentCadence: "semi_annual",
    })
    const out = text(renderToStaticMarkup(<PendingCapitalDetails pending={row} />))
    expect(out).toContain("Capital cost||$120,000")
    expect(out).toContain("Interest rate||5.00%")
    expect(out).toContain("Payment cadence||Semi-annual")
  })

  it("says Custom only when approval will store the per-period amounts", () => {
    const rows = [
      { periodNumber: 1, amortizationDue: 100000 },
      { periodNumber: 2, amortizationDue: 100000 },
    ]
    const custom = pending({
      amortizationShape: "custom",
      capitalLineItems: [item({ contractTotal: 200000, initialSales: 0, interestRate: 0, customRows: rows })],
    })
    expect(text(renderToStaticMarkup(<PendingCapitalDetails pending={custom} />))).toContain(
      "Amortization||Custom (per-period amounts)",
    )
    const noRows = pending({ amortizationShape: "custom", capitalLineItems: [item()] })
    expect(text(renderToStaticMarkup(<PendingCapitalDetails pending={noRows} />))).toContain(
      "Amortization||Symmetrical",
    )
  })

  it("renders nothing for a submission with no capital", () => {
    expect(renderToStaticMarkup(<PendingCapitalDetails pending={pending()} />)).toBe("")
  })
})
