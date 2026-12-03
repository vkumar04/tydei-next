import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { VendorPhase2FieldsCard } from "@/components/vendor/contracts/submission/vendor-phase2-fields-card"
import { buildSeededCapitalLineItem } from "@/components/contracts/capital-line-items-editor"

function card(over: { showCapital: boolean; capitalValuesOnItems: boolean }) {
  const noop = () => {}
  return renderToStaticMarkup(
    <VendorPhase2FieldsCard
      contractNumber=""
      onContractNumberChange={noop}
      annualValue=""
      onAnnualValueChange={noop}
      autoRenewal={false}
      onAutoRenewalChange={noop}
      terminationNoticeDays="90"
      onTerminationNoticeDaysChange={noop}
      gpoAffiliation=""
      onGpoAffiliationChange={noop}
      capitalCost="500000"
      onCapitalCostChange={noop}
      interestRate="5"
      onInterestRateChange={noop}
      termMonths="60"
      onTermMonthsChange={noop}
      downPayment="0"
      onDownPaymentChange={noop}
      paymentCadence="monthly"
      onPaymentCadenceChange={noop}
      amortizationShape="symmetrical"
      onAmortizationShapeChange={noop}
      {...over}
    />,
  )
}

const VALUE_INPUTS = [
  "vc-capital-cost",
  "vc-interest-rate",
  "vc-term-months",
  "vc-down-payment",
  "vc-payment-cadence",
]

describe("VendorPhase2FieldsCard capital inputs", () => {
  it("hides the capital value inputs once a capital item exists", () => {
    const html = card({ showCapital: true, capitalValuesOnItems: true })
    for (const id of VALUE_INPUTS) expect(html).not.toContain(`id="${id}"`)
    expect(html).toContain('id="vc-amortization-shape"')
    expect(html).toContain('data-testid="capital-values-on-items"')
  })

  it("shows them while the submission has no capital item", () => {
    const html = card({ showCapital: true, capitalValuesOnItems: false })
    for (const id of VALUE_INPUTS) expect(html).toContain(`id="${id}"`)
    expect(html).not.toContain('data-testid="capital-values-on-items"')
  })

  it("seeds the first item from values entered before it existed", () => {
    expect(
      buildSeededCapitalLineItem({
        financedTotal: 500000,
        contractName: "MAKO",
        downPayment: 50000,
        interestRatePercent: 5,
        termMonths: 48,
        paymentCadence: "quarterly",
      }),
    ).toMatchObject({
      contractTotal: 500000,
      initialSales: 50000,
      interestRatePercent: 5,
      termMonths: 48,
      paymentCadence: "quarterly",
    })
  })
})
