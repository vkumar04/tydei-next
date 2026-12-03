import { describe, expect, it } from "vitest"
import { Prisma } from "@/lib/generated/prisma/client"
import {
  createChangeProposalSchema,
  isRealProposalChange,
} from "@/lib/validators/change-proposals"
import { proposalChangeRows, proposedTermRows } from "@/lib/contracts/proposal-display"
import {
  marketShareTrend,
  summarizeMarketShare,
} from "@/lib/contracts/market-share-filter"
import { marketShareWindow, priorEqualLengthWindow } from "@/lib/vendor/market-share-window"
import { earnedRebateRate } from "@/lib/contracts/contract-matched-spend"
import { synthesizeVendorAlerts } from "@/lib/alerts/vendor-synthesizer"
import {
  isDocumentNavigation,
  matchVendorContractRoute,
} from "@/lib/vendor/contract-route-visibility"
import { rebateNotesForDisplay } from "@/lib/contracts/ledger-notes-display"
import { vendorAlertDivisionWhere } from "@/lib/alerts/vendor-alert-scope"
import {
  clientErrorMessage,
  failAction,
  isActionFailure,
  UserFacingError,
} from "@/lib/action-result"

const base = {
  contractId: "c-1",
  vendorId: "v-1",
  vendorName: "Vendor",
  proposalType: "contract_edit" as const,
}

describe("change proposal validation", () => {
  it("rejects a proposal with only blank or unchanged rows", () => {
    const r = createChangeProposalSchema.safeParse({
      ...base,
      changes: [
        { field: "", currentValue: "", proposedValue: "" },
        { field: "name", currentValue: "A", proposedValue: "A" },
      ],
    })
    expect(r.success).toBe(false)
  })

  it("keeps only the real changes", () => {
    const r = createChangeProposalSchema.parse({
      ...base,
      changes: [
        { field: "", currentValue: "", proposedValue: "" },
        { field: "name", currentValue: "A", proposedValue: " B " },
      ],
    })
    expect(r.changes).toEqual([{ field: "name", currentValue: "A", proposedValue: "B" }])
  })

  it("accepts proposed terms without field rows", () => {
    const r = createChangeProposalSchema.safeParse({
      ...base,
      changes: [],
      proposedTerms: { rebateRate: 3 },
    })
    expect(r.success).toBe(true)
    expect(isRealProposalChange({ field: "x", currentValue: "", proposedValue: "" })).toBe(false)
  })

  it("renders changes and terms as labelled rows", () => {
    expect(
      proposalChangeRows([{ field: "annualValue", currentValue: "1", proposedValue: "2" }]),
    ).toEqual([{ key: "0-annualValue", label: "Annual value ($)", current: "1", proposed: "2" }])
    expect(proposedTermRows({ rebateRate: 3 })).toEqual([
      { key: "rebateRate", label: "Rebate rate", value: "3" },
    ])
  })
})

describe("market share helpers", () => {
  it("summarizes vendor over market spend", () => {
    expect(
      summarizeMarketShare([
        { vendorSpend: 10, categoryTotal: 100 },
        { vendorSpend: 30, categoryTotal: 100 },
      ]),
    ).toEqual({ vendorSpend: 40, marketSpend: 200, sharePct: 20 })
  })

  it("derives trend from the prior period, not thresholds", () => {
    expect(marketShareTrend(60, null)).toBeNull()
    expect(marketShareTrend(60, 60.2)).toBe("flat")
    expect(marketShareTrend(10, 5)).toBe("up")
    expect(marketShareTrend(45, 50)).toBe("down")
  })

  it("windows each range and builds an equal-length prior window", () => {
    const now = new Date(2026, 6, 15, 12)
    expect(marketShareWindow("all", now).dateFrom).toBeUndefined()
    expect(new Date(marketShareWindow("qtd", now).dateFrom ?? "").getMonth()).toBe(6)
    const prior = priorEqualLengthWindow({
      from: new Date("2026-01-01T00:00:00Z"),
      to: new Date("2026-01-11T00:00:00Z"),
    })
    expect(prior?.from.toISOString()).toBe("2025-12-22T00:00:00.000Z")
  })
})

describe("earnedRebateRate", () => {
  it("divides earned rebates by spend inside the earned pay periods only", () => {
    const basis = earnedRebateRate(
      [
        {
          payPeriodStart: new Date("2026-01-01T00:00:00Z"),
          payPeriodEnd: new Date("2026-03-31T00:00:00Z"),
          rebateEarned: 3_000,
        },
        {
          payPeriodStart: new Date("2026-01-01T00:00:00Z"),
          payPeriodEnd: new Date("2026-03-31T00:00:00Z"),
          rebateEarned: 1_000,
        },
      ],
      [
        { day: new Date("2026-02-01T00:00:00Z"), spend: 100_000 },
        { day: new Date("2026-03-31T00:00:00Z"), spend: 100_000 },
        { day: new Date("2026-05-01T00:00:00Z"), spend: 500_000 },
      ],
      null,
      new Date("2026-06-01T00:00:00Z"),
    )
    expect(basis).toEqual({ rebateEarned: 4_000, periodSpend: 200_000, ratePct: 2 })
  })
})

describe("synthesizeVendorAlerts", () => {
  const now = new Date("2026-06-01T00:00:00Z")
  const contract = {
    id: "c-1",
    name: "Spine",
    status: "active",
    effectiveDate: new Date("2025-01-01T00:00:00Z"),
    expirationDate: new Date("2026-06-21T00:00:00Z"),
    facilityName: "Lighthouse Surgical Center",
    tier: {
      tierSpend: 90_000,
      nextTierNumber: 2,
      nextTierThreshold: 100_000,
      spendGap: 10_000,
      payableStep: true,
      periodEnd: "2026-06-30T00:00:00.000Z",
    },
  }

  it("emits expiring, tier and submission alerts on the vendor portal", () => {
    const r = synthesizeVendorAlerts({
      vendorId: "v-1",
      now,
      contracts: [contract],
      submissions: [
        {
          id: "p-1",
          contractName: "Hips",
          facilityName: null,
          status: "rejected",
          reviewedAt: new Date("2026-05-30T00:00:00Z"),
          reviewNotes: "Pricing missing",
          vendorDivisionId: "d-1",
        },
      ],
      existingAlerts: [],
    })
    expect(r.toCreate.map((a) => a.alertType).sort()).toEqual([
      "expiring_contract",
      "submission_decision",
      "tier_threshold",
    ])
    expect(r.toCreate.every((a) => a.portalType === "vendor" && a.vendorId === "v-1")).toBe(true)
    expect(r.toCreate.find((a) => a.alertType === "submission_decision")?.metadata.vendor_division_id).toBe("d-1")
    expect(r.toCreate.find((a) => a.alertType === "tier_threshold")?.dedupeKey).toBe(
      "vendor:tier_threshold:c-1:2:2026-06-30",
    )
  })

  it("does not recreate a dismissed alert and resolves stale ones", () => {
    const r = synthesizeVendorAlerts({
      vendorId: "v-1",
      now,
      contracts: [{ ...contract, tier: null }],
      submissions: [],
      existingAlerts: [
        {
          id: "a-1",
          alertType: "expiring_contract",
          contractId: "c-1",
          vendorId: "v-1",
          metadata: { dedupeKey: "vendor:expiring_contract:c-1" },
          status: "dismissed",
        },
        {
          id: "a-2",
          alertType: "tier_threshold",
          contractId: "c-1",
          vendorId: "v-1",
          metadata: { dedupeKey: "vendor:tier_threshold:c-1:2:2026-03-31" },
          status: "new_alert",
        },
      ],
    })
    expect(r.toCreate).toEqual([])
    expect(r.toResolve).toEqual(["a-2"])
  })
})

describe("vendor alert division scope", () => {
  it("is unrestricted for undefined and lists divisions otherwise", () => {
    expect(vendorAlertDivisionWhere(undefined)).toEqual({})
    expect(vendorAlertDivisionWhere(["d-1"])).toEqual({
      OR: [
        { metadata: { path: ["vendor_division_id"], equals: Prisma.AnyNull } },
        { metadata: { path: ["vendor_division_id"], equals: "d-1" } },
      ],
    })
  })
})

describe("vendor contract route matcher", () => {
  it("matches contract and pending detail/edit routes only", () => {
    expect(matchVendorContractRoute("/vendor/contracts/abc/edit")).toEqual({ kind: "contract", id: "abc" })
    expect(matchVendorContractRoute("/vendor/contracts/pending/p1/edit")).toEqual({ kind: "pending", id: "p1" })
    expect(matchVendorContractRoute("/vendor/contracts/new")).toBeNull()
    expect(matchVendorContractRoute("/vendor/contracts/pending")).toBeNull()
    expect(matchVendorContractRoute("/vendor/contracts")).toBeNull()
    expect(matchVendorContractRoute("/vendor/contracts/%E0%A4%A/edit")).toEqual({ kind: "malformed" })
  })

  it("checks only full-document GET navigations", () => {
    expect(isDocumentNavigation("GET", new Headers())).toBe(true)
    expect(isDocumentNavigation("POST", new Headers())).toBe(false)
    expect(isDocumentNavigation("GET", new Headers({ "next-action": "abc" }))).toBe(false)
    expect(isDocumentNavigation("GET", new Headers({ rsc: "1" }))).toBe(false)
    expect(isDocumentNavigation("GET", new Headers({ "next-router-prefetch": "1" }))).toBe(false)
    expect(isDocumentNavigation("GET", new Headers({ "sec-purpose": "prefetch" }))).toBe(false)
  })
})

describe("ledger notes display", () => {
  it("hides engine prefixes and term ids", () => {
    expect(rebateNotesForDisplay("[auto-carve-out-accrual] term:t-1 2026-Q1")).toBe(
      "Calculated carve-out accrual",
    )
    expect(rebateNotesForDisplay("[adjustment] credit memo")).toBe("Adjustment: credit memo")
    expect(rebateNotesForDisplay("manual")).toBe("manual")
    expect(rebateNotesForDisplay(null)).toBeNull()
  })
})

describe("action results", () => {
  it("returns user-facing messages and hides internal ones", () => {
    const silence = console.error
    console.error = () => undefined
    try {
      expect(failAction("[t]", new UserFacingError("Nope"), "Fallback")).toEqual({ ok: false, error: "Nope" })
      expect(failAction("[t]", new Error("db exploded"), "Fallback")).toEqual({ ok: false, error: "Fallback" })
    } finally {
      console.error = silence
    }
    expect(isActionFailure({ ok: false, error: "x" })).toBe(true)
    expect(isActionFailure({ ok: true, data: 1 })).toBe(false)
    expect(clientErrorMessage(new Error("An error occurred in the Server Components render."), "F")).toBe("F")
    expect(clientErrorMessage(new Error("Real message"), "F")).toBe("Real message")
  })
})
