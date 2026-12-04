import { describe, expect, it } from "vitest"
import {
  buildDividendReportCsv,
  buildDividendReportHtml,
  type DividendReportContext,
} from "../report-export"
import {
  DEFAULT_DIVIDEND_ASSUMPTIONS,
  computePurchaseDividendImpact,
  lineItemsToProforma,
  type ProformaLineItems,
  type PurchaseScenario,
} from "@/lib/financial-analysis/proforma-pnl"

const LINE_ITEMS: ProformaLineItems = {
  standardBillingRevenue: 20_000_000,
  contractualAdjustment: 10_000_000,
  salaryBenefits: 2_000_000,
  medicalSupplies: 3_000_000,
  smallEquipment: 0,
  officeExpenses: 0,
  legal: 0,
  computerServices: 0,
  managementFees: 0,
  billingCollection: 0,
  otherOutsideServices: 0,
  insurance: 1_000_000,
  administrative: 0,
  rentTiUtilities: 0,
  otherFacility: 0,
  repairsMaintenance: 0,
  propTax: 0,
  stateTaxes: 0,
  softwareMaintenance: 0,
  equipRentInterestOther: 0,
  caseVolume: 1_000,
}

const PURCHASE: PurchaseScenario = {
  productName: "Surgical Robot",
  supplyCostDeltaPerCase: 0,
  affectedCases: 0,
  incrementalCases: 100,
  revenueDeltaPerCase: 0,
  capitalOutlay: 1_000_000,
  capitalUsefulLifeYears: 10,
  recurringAnnualCost: 0,
  caseReimbursement: 12_000,
}

function makeContext(
  purchaseOverrides: Partial<PurchaseScenario> = {},
): DividendReportContext {
  const purchase: PurchaseScenario = { ...PURCHASE, ...purchaseOverrides }
  const impact = computePurchaseDividendImpact(
    lineItemsToProforma(LINE_ITEMS),
    purchase,
  )
  return {
    proposalName: "Robot Proposal",
    facilityLabel: "Lighthouse Surgical Center",
    lineItems: LINE_ITEMS,
    purchase,
    payorGroupNames: ["Orthopedics"],
    percentOfMedicare: 120,
    medicareRate: 10_000,
    facilityReimbursement: 12_000,
    totalSelectedVolume: 1_000,
    impact,
  }
}

function pnlSection(html: string): string {
  const start = html.indexOf("<h2>P&amp;L Impact")
  const end = html.indexOf("<h2>Enterprise Value Impact")
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return html.slice(start, end)
}

function footnote(html: string): string {
  const open = '<div class="footnote">'
  const start = html.indexOf(open)
  expect(start).toBeGreaterThan(-1)
  const from = start + open.length
  return html.slice(from, html.indexOf("</div>", from))
}

function csvMap(csv: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of csv.split("\n")) {
    const m = /^"((?:[^"]|"")*)","((?:[^"]|"")*)"$/.exec(line)
    expect(m).not.toBeNull()
    if (!m) continue
    out[m[1].replace(/""/g, '"')] = m[2].replace(/""/g, '"')
  }
  return out
}

describe("engine figures the report prints (derivation guard)", () => {
  it("computePurchaseDividendImpact produces the exact bridge the report renders", () => {
    const { impact } = makeContext()
    expect(impact.before.netOperatingIncome).toBe(4_000_000)
    expect(impact.after.netOperatingIncome).toBe(4_700_000)
    expect(impact.noiImpact).toBe(700_000)
    expect(impact.annualDividendBefore).toBe(3_200_000)
    expect(impact.operatingDividendImpact).toBe(560_000)
    expect(impact.annualCapitalCharge).toBe(100_000)
    expect(impact.annualDividendImpact).toBe(460_000)
    expect(
      impact.operatingDividendImpact - impact.annualCapitalCharge,
    ).toBe(impact.annualDividendImpact)
    expect(impact.annualDividendAfter).toBe(3_660_000)
  })
})

describe("buildDividendReportHtml — capital charge row (finding 6 regression)", () => {
  it("REGRESSION: the P&L carries an 'Annual capital charge' row BETWEEN NOI and the dividend", () => {
    const html = buildDividendReportHtml(makeContext())
    const pnl = pnlSection(html)

    const noi = pnl.indexOf("Net Operating Income")
    const charge = pnl.indexOf("Annual capital charge")
    const dividend = pnl.indexOf("Annual Dividend (Distributable CF)")

    expect(charge).toBeGreaterThan(-1)
    expect(noi).toBeGreaterThan(-1)
    expect(dividend).toBeGreaterThan(-1)
    expect(noi).toBeLessThan(charge)
    expect(charge).toBeLessThan(dividend)
  })

  it("prints the charge with the outlay ÷ useful-life divisor note and a negative change cell", () => {
    const pnl = pnlSection(buildDividendReportHtml(makeContext()))
    expect(pnl).toContain(
      `Annual capital charge <span class="note">($1,000,000 ÷ 10 yrs)</span>`,
    )
    expect(pnl).toContain(
      `<td class="num">—</td><td class="num">$100,000</td><td class="num" style="color:#b91c1c">−$100,000</td>`,
    )
  })

  it("the divisor comes from resolveCapitalUsefulLifeYears — absent useful life falls back to the DCF horizon", () => {
    const horizon = DEFAULT_DIVIDEND_ASSUMPTIONS.dcfProjectionYears
    expect(horizon).toBe(5)

    const ctx = makeContext({ capitalUsefulLifeYears: undefined })
    expect(ctx.impact.annualCapitalCharge).toBe(200_000)

    const pnl = pnlSection(buildDividendReportHtml(ctx))
    expect(pnl).toContain(`($1,000,000 ÷ ${horizon} yrs)`)
    expect(pnl).toContain(
      `<td class="num" style="color:#b91c1c">−$200,000</td>`,
    )
    expect(pnl).not.toContain("÷ 10 yrs")
  })

  it("the row ORDER mirrors the in-app DividendImpactSection table", () => {
    const pnl = pnlSection(buildDividendReportHtml(makeContext()))
    const order = [
      "Total Revenue",
      "Medical Supplies",
      "Other Variable Expenses",
      "Total Variable Expenses",
      "Fixed Expenses",
      "Net Operating Income",
      "Annual capital charge",
      "Annual Dividend (Distributable CF)",
      "Case Volume",
    ]
    const positions = order.map((label) => pnl.indexOf(label))
    positions.forEach((p, i) => {
      expect(p, `${order[i]} missing from the P&L table`).toBeGreaterThan(-1)
    })
    for (let i = 1; i < positions.length; i++) {
      expect(
        positions[i],
        `${order[i]} must come after ${order[i - 1]}`,
      ).toBeGreaterThan(positions[i - 1])
    }
  })
})

describe("buildDividendReportHtml — the NOI → dividend footnote", () => {
  it("states operating − capital = net, with figures matching the impact object", () => {
    const ctx = makeContext()
    const note = footnote(buildDividendReportHtml(ctx))

    expect(note).toBe(
      "Annual dividend = net operating income × 80% distributable cash flow, " +
        "less the $100,000 annual capital charge shown above " +
        "($1,000,000 outlay ÷ 10 yrs). " +
        "Change column: $560,000 operating − $100,000 capital = $460,000 net.",
    )

    const usd = (n: number) =>
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      }).format(n)
    expect(note).toContain(`${usd(ctx.impact.operatingDividendImpact)} operating`)
    expect(note).toContain(`${usd(ctx.impact.annualCapitalCharge)} capital`)
    expect(note).toContain(`= ${usd(ctx.impact.annualDividendImpact)} net.`)
  })

  it("with NO capital outlay the charge row and the capital clause are BOTH suppressed", () => {
    const ctx = makeContext({ capitalOutlay: 0, capitalUsefulLifeYears: 10 })
    expect(ctx.impact.annualCapitalCharge).toBe(0)
    expect(ctx.impact.operatingDividendImpact).toBe(560_000)
    expect(ctx.impact.annualDividendImpact).toBe(560_000)

    const html = buildDividendReportHtml(ctx)
    const pnl = pnlSection(html)
    expect(pnl).not.toContain("Annual capital charge")

    expect(footnote(html)).toBe(
      "Annual dividend = net operating income × 80% distributable cash flow. " +
        "Change column: $560,000 operating = $560,000 net.",
    )
    expect(html).not.toContain("÷ 0 yrs")
    expect(html).not.toContain("− $0 capital")
    expect(html).not.toContain("$0 operating")
  })
})

describe("buildDividendReportHtml — KPI tiles", () => {
  it("the dividend tile reads 'Annual Dividend (net of capital)' and the old label is gone", () => {
    const html = buildDividendReportHtml(makeContext())
    expect(html).toContain(
      `<div class="label">Annual Dividend (net of capital)</div>`,
    )
    expect(html).not.toContain("Dividend impact / yr")
    expect(html).toContain(
      `<div class="sub">$560,000 operating − $100,000 capital</div>`,
    )
  })

  it("without capital the tile sub-line falls back to before → after", () => {
    const html = buildDividendReportHtml(makeContext({ capitalOutlay: 0 }))
    expect(html).toContain(
      `<div class="label">Annual Dividend (net of capital)</div>`,
    )
    expect(html).toContain(`<div class="sub">$3,200,000 → $3,760,000</div>`)
  })
})

describe("buildDividendReportCsv — capital columns", () => {
  it("carries the new capital and operating-vs-net columns", () => {
    const csv = buildDividendReportCsv(makeContext())
    for (const label of [
      "Capital useful life years",
      "Annual capital charge",
      "Operating dividend impact per year (before capital charge)",
      "Net annual dividend impact (operating less capital charge)",
      "Annual dividend after (net of capital charge)",
    ]) {
      expect(csv, `missing CSV column: ${label}`).toContain(`"${label}",`)
    }
  })

  it("the two AMBIGUOUS old column names are gone as standalone cells", () => {
    const csv = buildDividendReportCsv(makeContext())
    expect(csv).not.toContain(`"Annual dividend after",`)
    expect(csv).not.toContain(`"Annual dividend impact",`)
    expect(csv).toContain(`"Annual dividend after (net of capital charge)",`)
    expect(csv).toContain(
      `"Net annual dividend impact (operating less capital charge)",`,
    )
  })

  it("the CSV arithmetic reconciles: outlay ÷ life = charge, operating − charge = net", () => {
    const map = csvMap(buildDividendReportCsv(makeContext()))

    const outlay = Number(map["Capital outlay"])
    const life = Number(map["Capital useful life years"])
    const charge = Number(map["Annual capital charge"])
    const operating = Number(
      map["Operating dividend impact per year (before capital charge)"],
    )
    const net = Number(
      map["Net annual dividend impact (operating less capital charge)"],
    )
    const before = Number(map["Annual dividend before"])
    const after = Number(map["Annual dividend after (net of capital charge)"])

    expect(outlay).toBe(1_000_000)
    expect(life).toBe(10)
    expect(charge).toBe(outlay / life)
    expect(net).toBe(operating - charge)
    expect(after).toBe(before + net)
    expect(Number(map["Distributable share of NOI percent"])).toBe(80)
    expect(Number(map["NOI impact per year"]) * 0.8).toBe(operating)
  })

  it("reports a zero charge (not a NaN divisor) when there is no outlay", () => {
    const map = csvMap(buildDividendReportCsv(makeContext({ capitalOutlay: 0 })))
    expect(map["Capital outlay"]).toBe("0")
    expect(map["Annual capital charge"]).toBe("0")
    expect(map["Capital useful life years"]).toBe("10")
    expect(
      Number(map["Net annual dividend impact (operating less capital charge)"]),
    ).toBe(
      Number(map["Operating dividend impact per year (before capital charge)"]),
    )
  })
})

describe("built-in CMS Medicare rates", () => {
  it("names the CMS source when the built-in rates feed the report", () => {
    const ctx = { ...makeContext(), medicareRatesBuiltIn: true }
    const html = buildDividendReportHtml(ctx)
    expect(html).toContain("data-medicare-source")
    expect(html).toContain(
      "CMS CY2026 ASC national unadjusted rates (Addendum AA, January 2026)",
    )
    expect(html).toContain("Medicare rate / case (CMS CY2026)")
    expect(html).toContain("Facility reimbursement / case (CMS CY2026)")
    expect(html).not.toContain("illustrative")
    expect(csvMap(buildDividendReportCsv(ctx))["Medicare rate source"]).toBe(
      "CMS CY2026 ASC national unadjusted rates (Addendum AA, January 2026)",
    )
  })

  it("prints no built-in source when the rates were uploaded or entered", () => {
    const ctx = makeContext()
    const html = buildDividendReportHtml(ctx)
    expect(html).not.toContain("data-medicare-source")
    expect(html).not.toContain("(CMS CY2026)")
    expect(csvMap(buildDividendReportCsv(ctx))["Medicare rate source"]).toBe(
      "Uploaded or entered rates",
    )
  })
})

describe("Medicare rate coverage", () => {
  it("carries 'rate blend covers N of M' into the HTML and the CSV", () => {
    const ctx = {
      ...makeContext(),
      rateCoverageNote: "Rate blend covers 3,246 of 5,339 selected cases",
    }
    const html = buildDividendReportHtml(ctx)
    expect(html).toContain("data-medicare-rate-coverage")
    expect(html).toContain("Rate blend covers 3,246 of 5,339 selected cases")
    expect(csvMap(buildDividendReportCsv(ctx))["Medicare rate coverage"]).toBe(
      "Rate blend covers 3,246 of 5,339 selected cases",
    )
  })

  it("prints no coverage row when every selected case is rated", () => {
    const ctx = makeContext()
    expect(buildDividendReportHtml(ctx)).not.toContain("data-medicare-rate-coverage")
    expect(csvMap(buildDividendReportCsv(ctx))["Medicare rate coverage"]).toBe("")
  })
})
