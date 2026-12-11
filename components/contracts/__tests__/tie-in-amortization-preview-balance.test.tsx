import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { TieInAmortizationPreview } from "@/components/contracts/tie-in-amortization-preview"

function rows(last: number) {
  return Array.from({ length: 12 }, (_, i) => ({
    periodNumber: i + 1,
    amortizationDue: i === 11 ? last : 100,
  }))
}

function render(customRows: { periodNumber: number; amortizationDue: number }[]) {
  return renderToStaticMarkup(
    <TieInAmortizationPreview
      capitalCost={1200}
      downPayment={0}
      interestRate={0}
      termMonths={12}
      paymentCadence="monthly"
      effectiveStart="2026-01-01"
      amortizationShape="custom"
      customRows={customRows}
      onCustomRowsChange={() => {}}
    />,
  )
}

describe("TieInAmortizationPreview balance warning", () => {
  it("does not warn on a schedule the server accepts (closing balance within $1)", () => {
    const html = render(rows(100.8))
    expect(html).not.toContain("amortization-preview-balance-problem")
  })

  it("warns with the server's message when the schedule leaves a balance", () => {
    const html = render(rows(50))
    expect(html).toContain("amortization-preview-balance-problem")
    expect(html).toContain("unpaid after period 12")
  })
})
