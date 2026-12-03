import { describe, expect, it } from "vitest"
import {
  choosePricingContract,
  clampVariancePercent,
  findDuplicate,
  invoiceValidationTotals,
  statedTotalMismatch,
  unitFactor,
  validateInvoiceLines,
  MAX_STORED_VARIANCE_PERCENT,
  type PoRef,
  type PricingCandidate,
  type ValidationLineInput,
} from "@/lib/invoices/validation"
import { invoiceRowValidation, summarizeInvoices } from "@/lib/invoices/list-row"

function candidate(
  contractId: string,
  unitPrice: number,
  effective = "2024-01-01",
): PricingCandidate {
  return {
    contractId,
    contractName: `Contract ${contractId}`,
    unitPrice,
    uom: "EA",
    contractEffectiveDate: new Date(`${effective}T00:00:00Z`),
  }
}

function pricing(entries: Record<string, PricingCandidate[]>): Map<string, PricingCandidate[]> {
  return new Map(Object.entries(entries))
}

function line(
  id: string,
  vendorItemNo: string | null,
  invoicePrice: number,
  invoiceQuantity: number,
  uom: string | null = null,
): ValidationLineInput {
  return { id, vendorItemNo, invoicePrice, invoiceQuantity, uom }
}

const ARTHREX = pricing({
  "ar-2324bccs": [candidate("arthrex", 672)],
  "ar-8400cds": [candidate("arthrex", 225)],
  "ar-6421": [candidate("arthrex", 540)],
  "ar-8500bc": [candidate("arthrex", 225)],
})

const STRYKER = pricing({
  "0606-563-000": [candidate("flex", 500.4, "2021-01-05")],
  "0702-020-000": [candidate("flex", 278.32, "2021-01-05")],
  "5536-b-500": [candidate("mako", 4249.5, "2025-01-27"), candidate("flex", 1400, "2021-01-05")],
})

const PO_00001: PoRef = {
  contractId: null,
  lines: [
    { vendorItemNo: "AR-8400CDS", quantity: 4, unitPrice: 225, contractId: null },
    { vendorItemNo: "AR-2324BCCS", quantity: 2, unitPrice: 672, contractId: null },
    { vendorItemNo: "AR-6421", quantity: 1, unitPrice: 540, contractId: null },
  ],
}

const PO_00003: PoRef = {
  contractId: null,
  lines: [
    { vendorItemNo: "0702-020-000", quantity: 12, unitPrice: 278.32, contractId: null },
    { vendorItemNo: "0606-563-000", quantity: 2, unitPrice: 500.4, contractId: null },
  ],
}

describe("validateInvoiceLines — the five planted problems", () => {
  it("passes a correct invoice that matches its PO at contract price", () => {
    const result = validateInvoiceLines({
      lines: [
        line("a", "AR-2324BCCS", 672, 2),
        line("b", "AR-8400CDS", 225, 4),
        line("c", "AR-6421", 540, 1),
      ],
      pricingBySku: ARTHREX,
      po: PO_00001,
      earlierPoBilling: [],
    })
    expect(result.every((r) => r.flags.length === 0)).toBe(true)
    expect(result.every((r) => r.varianceAmount === 0)).toBe(true)
    expect(result.map((r) => r.poExcessAmount)).toEqual([0, 0, 0])
  })

  it("flags a price above contract with the dollar variance: 10 × (99.53 − 90.48) = 90.50", () => {
    const [r] = validateInvoiceLines({
      lines: [line("a", "74016465", 99.53, 10)],
      pricingBySku: pricing({ "74016465": [candidate("sn", 90.48)] }),
      po: null,
      earlierPoBilling: [],
    })
    expect(r!.flags).toEqual(["price_variance"])
    expect(r!.varianceAmount).toBe(90.5)
    expect(r!.variancePercent).toBe(10)
    expect(r!.severity).toBe("critical")
  })

  it("flags quantity over the PO: 15 billed against 12 ordered = 3 × 278.32 = 834.96", () => {
    const result = validateInvoiceLines({
      lines: [line("a", "0606-563-000", 500.4, 2), line("b", "0702-020-000", 278.32, 15)],
      pricingBySku: STRYKER,
      po: PO_00003,
      earlierPoBilling: [],
    })
    expect(result[0]!.flags).toEqual([])
    expect(result[1]!.flags).toEqual(["quantity_over_po"])
    expect(result[1]!.poExcessQuantity).toBe(3)
    expect(result[1]!.poExcessAmount).toBe(834.96)
    expect(result[1]!.varianceAmount).toBe(0)
  })

  it("flags an item that is on no contract as off-contract, with no contract price", () => {
    const result = validateInvoiceLines({
      lines: [line("a", "AR-8500BC", 225, 2), line("b", "QA-NOT-ON-CONTRACT-9", 1200, 1)],
      pricingBySku: ARTHREX,
      po: null,
      earlierPoBilling: [],
    })
    expect(result[0]!.flags).toEqual([])
    expect(result[1]!.flags).toEqual(["off_contract"])
    expect(result[1]!.contractPrice).toBeNull()
    expect(result[1]!.varianceAmount).toBeNull()
    const totals = invoiceValidationTotals(
      result.map((r, i) => ({
        totalLineCost: i === 0 ? 450 : 1200,
        invoiceQuantity: i === 0 ? 2 : 1,
        contractPrice: r.contractPrice,
        varianceAmount: r.varianceAmount,
        poExcessAmount: r.poExcessAmount,
        flags: r.flags,
      })),
    )
    expect(totals.contractTotal).toBe(450)
    expect(totals.offContractAmount).toBe(1200)
    expect(totals.priceVariance).toBe(0)
  })

  it("flags a box-of-12 price as a unit mismatch with $0 true variance, not an 1100% overcharge", () => {
    const [r] = validateInvoiceLines({
      lines: [line("a", "0702-020-000", 3339.84, 1, "BX")],
      pricingBySku: STRYKER,
      po: null,
      earlierPoBilling: [],
    })
    expect(r!.flags).toEqual(["uom_mismatch"])
    expect(r!.uomMultiple).toBe(12)
    expect(r!.varianceAmount).toBe(0)
    expect(r!.variancePercent).toBeNull()
    expect(r!.severity).toBeNull()
  })

  it("flags the later of two invoices with the same number from one vendor", () => {
    const original = {
      id: "inv-1",
      invoiceNumber: "QA-INV-1001",
      invoiceDate: new Date("2026-12-03T00:00:00Z"),
      totalInvoiceCost: 2784,
      createdAt: new Date("2026-12-03T13:12:23Z"),
    }
    const copy = { ...original, id: "inv-2", invoiceNumber: " qa-inv-1001 ", createdAt: new Date("2026-12-03T13:12:34Z") }
    expect(findDuplicate(copy, [original])).toEqual({
      kind: "duplicate_invoice",
      invoiceId: "inv-1",
      invoiceNumber: "QA-INV-1001",
    })
    expect(findDuplicate(original, [copy])).toBeNull()
  })
})

describe("PO quantity — earlier invoices count against the same PO", () => {
  it("leaves nothing for a second invoice once the first billed the whole PO", () => {
    const result = validateInvoiceLines({
      lines: [line("a", "0606-563-000", 500.4, 2)],
      pricingBySku: STRYKER,
      po: PO_00003,
      earlierPoBilling: [{ vendorItemNo: "0606-563-000", invoiceQuantity: 2, invoicePrice: 500.4 }],
    })
    expect(result[0]!.poRemainingQuantity).toBe(0)
    expect(result[0]!.poExcessQuantity).toBe(2)
    expect(result[0]!.poExcessAmount).toBe(1000.8)
  })

  it("allows partial shipments that add up to the PO quantity", () => {
    const result = validateInvoiceLines({
      lines: [line("a", "0702-020-000", 278.32, 6)],
      pricingBySku: STRYKER,
      po: PO_00003,
      earlierPoBilling: [{ vendorItemNo: "0702-020-000", invoiceQuantity: 6, invoicePrice: 278.32 }],
    })
    expect(result[0]!.flags).toEqual([])
    expect(result[0]!.poRemainingQuantity).toBe(6)
  })

  it("lets an earlier credit give quantity back to the PO", () => {
    const result = validateInvoiceLines({
      lines: [line("a", "0702-020-000", 278.32, 3)],
      pricingBySku: STRYKER,
      po: PO_00003,
      earlierPoBilling: [
        { vendorItemNo: "0702-020-000", invoiceQuantity: 12, invoicePrice: 278.32 },
        { vendorItemNo: "0702-020-000", invoiceQuantity: -3, invoicePrice: 278.32 },
      ],
    })
    expect(result[0]!.flags).toEqual([])
  })

  it("converts a box-priced line to PO units: one box of 12 fills a 12-each PO line", () => {
    const fits = validateInvoiceLines({
      lines: [line("a", "0702-020-000", 3339.84, 1)],
      pricingBySku: STRYKER,
      po: PO_00003,
      earlierPoBilling: [],
    })
    expect(fits[0]!.flags).toEqual(["uom_mismatch"])
    const over = validateInvoiceLines({
      lines: [line("a", "0702-020-000", 3339.84, 2)],
      pricingBySku: STRYKER,
      po: PO_00003,
      earlierPoBilling: [],
    })
    expect(over[0]!.flags).toEqual(["uom_mismatch", "quantity_over_po"])
    expect(over[0]!.poExcessQuantity).toBe(1)
    expect(over[0]!.poExcessAmount).toBe(3339.84)
  })

  it("does not judge a credit line's quantity and counts it within the same invoice", () => {
    const result = validateInvoiceLines({
      lines: [line("a", "0702-020-000", 278.32, -1), line("b", "0702-020-000", 278.32, 13)],
      pricingBySku: STRYKER,
      po: PO_00003,
      earlierPoBilling: [],
    })
    expect(result[0]!.flags).toEqual([])
    expect(result[0]!.varianceAmount).toBe(0)
    expect(result[1]!.flags).toEqual([])
  })
})

describe("choosePricingContract — a SKU on two contracts", () => {
  const both = STRYKER.get("5536-b-500")!

  it("uses the PO line's contract first, then the PO's contract", () => {
    expect(choosePricingContract(both, 1400, "mako", "flex")).toMatchObject({
      source: "po_line",
      candidate: { contractId: "mako" },
    })
    expect(choosePricingContract(both, 1400, null, "mako")).toMatchObject({
      source: "po",
      candidate: { contractId: "mako" },
    })
    expect(choosePricingContract(both, 1400, "not-a-candidate", "mako")).toMatchObject({
      source: "po",
    })
  })

  it("falls back to the contract whose price is closest to the invoice price", () => {
    expect(choosePricingContract(both, 1400, null, null)).toMatchObject({
      source: "closest_price",
      candidate: { contractId: "flex" },
    })
    expect(choosePricingContract(both, 4300, null, null)).toMatchObject({
      candidate: { contractId: "mako" },
    })
  })

  it("breaks ties by lower price, then later effective date, then contract id", () => {
    const tie = [candidate("b", 110), candidate("a", 90)]
    expect(choosePricingContract(tie, 100, null, null)!.candidate.contractId).toBe("a")
    const samePrice = [candidate("old", 100, "2020-01-01"), candidate("new", 100, "2025-01-01")]
    expect(choosePricingContract(samePrice, 100, null, null)!.candidate.contractId).toBe("new")
    const identical = [candidate("z", 100), candidate("c", 100)]
    expect(choosePricingContract(identical, 100, null, null)!.candidate.contractId).toBe("c")
    expect(choosePricingContract([...identical].reverse(), 100, null, null)!.candidate.contractId).toBe("c")
  })

  it("reports which contract was used and how many others carry the SKU", () => {
    const [r] = validateInvoiceLines({
      lines: [line("a", "5536-B-500", 1400, 1)],
      pricingBySku: STRYKER,
      po: null,
      earlierPoBilling: [],
    })
    expect(r).toMatchObject({
      contractId: "flex",
      contractSource: "closest_price",
      otherContractCount: 1,
      varianceAmount: 0,
      flags: [],
    })
  })
})

describe("variance bounds", () => {
  it("keeps a 1000%+ variance that is not a whole multiple as a price variance", () => {
    const [r] = validateInvoiceLines({
      lines: [line("a", "AR-8400CDS", 3487.5, 1)],
      pricingBySku: ARTHREX,
      po: null,
      earlierPoBilling: [],
    })
    expect(r!.flags).toEqual(["price_variance"])
    expect(r!.variancePercent).toBe(1450)
    expect(r!.varianceAmount).toBe(3262.5)
  })

  it("clamps a stored percent to the column's range", () => {
    expect(clampVariancePercent(1e12)).toBe(MAX_STORED_VARIANCE_PERCENT)
    expect(clampVariancePercent(-1e12)).toBe(-MAX_STORED_VARIANCE_PERCENT)
    expect(clampVariancePercent(10.004)).toBe(10)
  })

  it("uses the canonical near-integer-multiple rule in both directions", () => {
    expect(unitFactor(278.32, 3339.84)).toEqual({ mismatch: true, multiple: 12, unitsPerInvoiceUnit: 12 })
    expect(unitFactor(3339.84, 278.32)).toEqual({
      mismatch: true,
      multiple: 12,
      unitsPerInvoiceUnit: 1 / 12,
    })
    expect(unitFactor(90.48, 99.53).mismatch).toBe(false)
    expect(unitFactor(null, 10).mismatch).toBe(false)
  })
})

describe("duplicates and stated totals", () => {
  const base = {
    id: "a",
    invoiceNumber: "INV-1",
    invoiceDate: new Date("2026-11-01T00:00:00Z"),
    totalInvoiceCost: 500,
    createdAt: new Date("2026-11-02T10:00:00Z"),
  }

  it("flags a different number with the same total and date as a possible duplicate", () => {
    const later = { ...base, id: "b", invoiceNumber: "INV-2", createdAt: new Date("2026-11-03T10:00:00Z") }
    expect(findDuplicate(later, [base])).toMatchObject({ kind: "possible_duplicate", invoiceId: "a" })
    expect(findDuplicate({ ...later, totalInvoiceCost: 501 }, [base])).toBeNull()
    expect(
      findDuplicate({ ...later, invoiceDate: new Date("2026-11-02T00:00:00Z") }, [base]),
    ).toBeNull()
  })

  it("orders invoices created at the same instant by id", () => {
    const twin = { ...base, id: "b" }
    expect(findDuplicate(twin, [base])).toMatchObject({ kind: "duplicate_invoice", invoiceId: "a" })
    expect(findDuplicate(base, [twin])).toBeNull()
  })

  it("compares a stated total with the computed total to the cent", () => {
    expect(statedTotalMismatch(null, 100)).toBeNull()
    expect(statedTotalMismatch(100, 100.004)).toBeNull()
    expect(statedTotalMismatch(4086.9, 3636.9)).toBe(450)
  })
})

describe("list rows and summary read only persisted validation", () => {
  const priced = {
    isFlagged: false,
    totalLineCost: 995.3,
    invoiceQuantity: 10,
    contractPrice: 90.48,
    varianceAmount: 90.5,
    poExcessAmount: 0,
    validationFlags: ["price_variance"],
  }
  const offContract = {
    isFlagged: false,
    totalLineCost: 1200,
    invoiceQuantity: 1,
    contractPrice: null,
    varianceAmount: null,
    poExcessAmount: 0,
    validationFlags: ["off_contract"],
  }
  const invoice = {
    status: "pending",
    disputeStatus: "none",
    totalInvoiceCost: 2195.3,
    validatedAt: new Date("2026-12-03T00:00:00Z"),
    validationFlags: [] as string[],
    lineItems: [priced, offContract],
  }

  it("never prices an off-contract line at its own invoice price", () => {
    const row = invoiceRowValidation(invoice)
    expect(row.totalContractCost).toBe(904.8)
    expect(row.variance).toBe(90.5)
    expect(row.offContractAmount).toBe(1200)
    expect(row.flags).toEqual(["price_variance", "off_contract"])
    expect(row.hasFindings).toBe(true)
  })

  it("reports an invoice that was never validated as not validated, not as a match", () => {
    const row = invoiceRowValidation({ ...invoice, validatedAt: null })
    expect(row.validated).toBe(false)
    expect(row.totalContractCost).toBeNull()
    expect(row.hasFindings).toBe(false)
  })

  it("summary: flagged variance covers open reviews only and the average uses overcharged lines only", () => {
    const undercharged = {
      ...invoice,
      lineItems: [{ ...priced, varianceAmount: -400, validationFlags: ["price_variance"] }],
    }
    const stats = summarizeInvoices([
      invoice,
      undercharged,
      { ...invoice, disputeStatus: "resolved" },
      { ...invoice, status: "verified" },
      { ...invoice, status: "submitted", validatedAt: null },
    ])
    expect(stats.totalInvoices).toBe(5)
    expect(stats.awaitingReview).toBe(4)
    expect(stats.awaitingWithFindings).toBe(3)
    expect(stats.notValidated).toBe(1)
    expect(stats.flaggedVariance).toBe(90.5)
    expect(stats.flaggedVariancePercent).toBeCloseTo((90.5 / 904.8) * 100, 6)
    expect(stats.recovered).toBe(90.5)
    expect(stats.approved).toBe(1)
  })
})
