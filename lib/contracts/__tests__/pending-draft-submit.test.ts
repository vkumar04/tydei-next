import { describe, it, expect } from "vitest"
import {
  DRAFT_DATE_ORDER_MESSAGE,
  DRAFT_DATES_REQUIRED_MESSAGE,
  DRAFT_TERM_NAME_REQUIRED_MESSAGE,
  pendingDraftSubmitProblem,
  type StoredPendingDraft,
} from "@/lib/contracts/pending-draft-submit"
import { CAPITAL_ON_OTHER_TYPE_MESSAGE } from "@/lib/contracts/pending-capital-items"
import {
  FACILITY_HIDDEN_PENDING_STATUSES,
  facilityVisiblePendingContractWhere,
  isFacilityVisiblePendingStatus,
} from "@/lib/contracts/pending-facility-visibility"
import { mapPendingStatus } from "@/lib/contracts/merged-contract"

const TIER = { tierNumber: 1, spendMin: 0, rebateType: "percent_of_spend", rebateValue: 2 }

function draft(over: Partial<StoredPendingDraft> = {}): StoredPendingDraft {
  return {
    vendorId: "v1",
    vendorName: "Vendor",
    facilityId: "f1",
    facilityName: "Lighthouse Surgical Center",
    contractName: "Knee pricing",
    contractType: "usage",
    effectiveDate: new Date("2027-01-01"),
    expirationDate: new Date("2029-12-31"),
    totalValue: 1000,
    contractNumber: null,
    annualValue: null,
    gpoAffiliation: null,
    performancePeriod: "quarterly",
    rebatePayPeriod: "quarterly",
    autoRenewal: false,
    terminationNoticeDays: 90,
    capitalCost: null,
    interestRate: null,
    termMonths: null,
    downPayment: null,
    paymentCadence: null,
    amortizationShape: null,
    capitalLineItems: null,
    tieInContractId: null,
    division: null,
    vendorDivisionId: null,
    terms: [{ termName: "Spend", termType: "spend_rebate", appliesTo: "all_products", tiers: [TIER] }],
    documents: [],
    pricingData: null,
    notes: null,
    ...over,
  }
}

describe("pendingDraftSubmitProblem (full validation on submit)", () => {
  it("accepts a complete draft", () => {
    expect(pendingDraftSubmitProblem(draft())).toBeNull()
  })

  it("requires both dates in order", () => {
    expect(pendingDraftSubmitProblem(draft({ effectiveDate: null }))).toBe(DRAFT_DATES_REQUIRED_MESSAGE)
    expect(pendingDraftSubmitProblem(draft({ expirationDate: null }))).toBe(DRAFT_DATES_REQUIRED_MESSAGE)
    expect(
      pendingDraftSubmitProblem(draft({ expirationDate: new Date("2026-01-01") })),
    ).toBe(DRAFT_DATE_ORDER_MESSAGE)
  })

  it("requires named terms with at least one tier", () => {
    expect(
      pendingDraftSubmitProblem(
        draft({ terms: [{ termName: " ", termType: "spend_rebate", tiers: [TIER] }] }),
      ),
    ).toBe(DRAFT_TERM_NAME_REQUIRED_MESSAGE)
    expect(
      pendingDraftSubmitProblem(
        draft({ terms: [{ termName: "Spend", termType: "spend_rebate", tiers: [] }] }),
      ),
    ).toMatch(/"Spend" has no tiers/)
  })

  it("requires a category on a category-scoped term", () => {
    expect(
      pendingDraftSubmitProblem(
        draft({
          terms: [
            {
              termName: "Spine only",
              termType: "spend_rebate",
              appliesTo: "specific_category",
              scopedCategoryIds: [],
              tiers: [TIER],
            },
          ],
        }),
      ),
    ).toMatch(/Choose a category for "Spine only"/)
  })

  it("refuses capital values on a contract type that is not capital or tie-in", () => {
    expect(pendingDraftSubmitProblem(draft({ capitalCost: 5000 }))).toBe(CAPITAL_ON_OTHER_TYPE_MESSAGE)
    expect(pendingDraftSubmitProblem(draft({ contractType: "capital", capitalCost: 5000 }))).toBeNull()
  })

  it("runs the per-period capital balance check", () => {
    const problem = pendingDraftSubmitProblem(
      draft({
        contractType: "capital",
        amortizationShape: "custom",
        capitalLineItems: [
          {
            description: "Robot",
            contractTotal: 100_000,
            initialSales: 0,
            interestRate: 0,
            termMonths: 2,
            paymentType: "variable",
            paymentCadence: "monthly",
            customRows: [
              { periodNumber: 1, amortizationDue: 10 },
              { periodNumber: 2, amortizationDue: 10 },
            ],
          },
        ],
      }),
    )
    expect(problem).toMatch(/^The per-period capital amounts were not accepted:/)
  })

  it("re-checks the capital columns against the capital items", () => {
    const item = {
      description: "Robot",
      contractTotal: 100_000,
      initialSales: 0,
      interestRate: 0.05,
      termMonths: 60,
      paymentType: "fixed",
      paymentCadence: "monthly",
    }
    const base = {
      contractType: "capital",
      amortizationShape: "symmetrical",
      capitalLineItems: [item],
      interestRate: 0.05,
      termMonths: 60,
      paymentCadence: "monthly",
    }
    expect(pendingDraftSubmitProblem(draft({ ...base, capitalCost: 100_000, downPayment: 0 }))).toBeNull()
    expect(
      pendingDraftSubmitProblem(draft({ ...base, capitalCost: 250_000, downPayment: 0 })),
    ).toMatch(/^Capital Cost does not match this draft's capital items/)
  })

  it("reports a structurally invalid row", () => {
    expect(pendingDraftSubmitProblem(draft({ contractType: "not_a_type" }))).toMatch(
      /^Contract data was invalid — Contract type must be one of usage, /,
    )
  })
})

describe("facility visibility of pending contracts", () => {
  it("hides drafts and nothing else", () => {
    expect(FACILITY_HIDDEN_PENDING_STATUSES).toEqual(["draft"])
    expect(isFacilityVisiblePendingStatus("draft")).toBe(false)
    for (const s of ["submitted", "approved", "rejected", "revision_requested", "withdrawn"]) {
      expect(isFacilityVisiblePendingStatus(s)).toBe(true)
    }
    expect(facilityVisiblePendingContractWhere("f1")).toEqual({
      AND: [{ facilityId: "f1" }, { status: { notIn: ["draft"] } }],
    })
  })

  it("the facility merged list maps a draft submission to nothing", () => {
    expect(mapPendingStatus("draft")).toBeNull()
    expect(mapPendingStatus("submitted")).toBe("pending")
  })
})
