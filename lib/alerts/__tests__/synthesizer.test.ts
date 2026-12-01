/**
 * Tests for the pure alert synthesizer (lib/alerts/synthesizer.ts).
 * Covers each rule's create + resolve lifecycle and idempotency.
 */

import { describe, it, expect } from "vitest"
import {
  synthesizeAlertsForFacility,
  OFF_CONTRACT_DOLLAR_THRESHOLD,
  TIER_THRESHOLD_PERCENT,
  type SynthInput,
  type SynthCogRecord,
  type SynthContract,
  type SynthRebate,
  type SynthPaymentSchedule,
  type SynthExistingAlert,
} from "../synthesizer"

const FACILITY = "fac-1"
const NOW = new Date("2026-04-18T00:00:00.000Z")

function baseInput(partial: Partial<SynthInput> = {}): SynthInput {
  return {
    facilityId: FACILITY,
    now: NOW,
    cogRecords: [],
    contracts: [],
    rebates: [],
    paymentSchedules: [],
    existingAlerts: [],
    ...partial,
  }
}

// ─── off_contract ─────────────────────────────────────────────────

describe("synthesizer: off_contract", () => {
  const offRow = (overrides: Partial<SynthCogRecord> = {}): SynthCogRecord => ({
    id: "r-1",
    poNumber: "PO-100",
    vendorId: "vend-1",
    vendorName: "Acme",
    inventoryNumber: "SKU-1",
    inventoryDescription: "Widget",
    unitCost: 600,
    quantity: 1,
    extendedPrice: 600,
    contractPrice: null,
    matchStatus: "off_contract_item",
    transactionDate: new Date("2026-04-10"),
    ...overrides,
  })

  it("creates an alert when vendor exceeds the dollar threshold", () => {
    const input = baseInput({
      cogRecords: [offRow({ id: "r-1", extendedPrice: OFF_CONTRACT_DOLLAR_THRESHOLD + 500 })],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("off_contract")
    expect(toCreate[0].vendorId).toBe("vend-1")
    expect(toResolve).toEqual([])
  })

  it("rolls up multiple POs into ONE vendor-level alert (2026-06-21 refactor)", () => {
    const input = baseInput({
      cogRecords: [
        offRow({ id: "a", poNumber: "PO-100", extendedPrice: 2000 }),
        offRow({ id: "b", poNumber: "PO-200", extendedPrice: 2000 }),
      ],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    // One alert per vendor, NOT one per PO.
    expect(toCreate).toHaveLength(1)
    const meta = toCreate[0].metadata as {
      po_id: string
      item_count: number
      total_amount: number
      dedupeKey: string
    }
    expect(meta.po_id).toBe("") // rollup, not PO-scoped
    expect(meta.item_count).toBe(2)
    expect(meta.total_amount).toBe(4000)
    expect(meta.dedupeKey).toBe("off_contract:vend-1:rollup")
  })

  it("skips vendors below both thresholds", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 100 })], // 1 item, $100 → under both thresholds
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("is idempotent when a vendor rollup alert already exists", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 5000 })],
      existingAlerts: [
        {
          id: "existing-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:rollup" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toResolve).toEqual([])
  })

  it("auto-resolves a legacy per-PO alert, replacing it with the vendor rollup", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 5000 })],
      existingAlerts: [
        {
          id: "legacy-po",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:PO-100" }, // old per-PO key
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    // The legacy per-PO row resolves (its key is no longer kept) and ONE
    // vendor rollup is created in its place.
    expect(toResolve).toEqual(["legacy-po"])
    expect(toCreate).toHaveLength(1)
    expect((toCreate[0].metadata as { dedupeKey: string }).dedupeKey).toBe(
      "off_contract:vend-1:rollup",
    )
  })

  it("does NOT re-create a dismissed off_contract condition (dismiss sticks)", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 5000 })],
      existingAlerts: [
        {
          id: "dismissed-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:rollup" },
          status: "dismissed",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([]) // suppressed by the dismissed row
    expect(toResolve).toEqual([]) // dismissed rows are never flipped to resolved
  })

  it("resolves an existing off_contract alert when the PO no longer appears", () => {
    const input = baseInput({
      cogRecords: [], // nothing off-contract anymore
      existingAlerts: [
        {
          id: "stale-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:PO-100" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toResolve).toEqual(["stale-1"])
  })
})

// ─── expiring_contract ────────────────────────────────────────────

describe("synthesizer: expiring_contract", () => {
  const contract = (overrides: Partial<SynthContract> = {}): SynthContract => ({
    id: "c-1",
    name: "Acme Supply",
    status: "active",
    expirationDate: new Date("2026-06-01"),
    annualValue: 100000,
    vendorId: "vend-1",
    vendorName: "Acme",
    currentSpend: 0,
    tiers: [],
    ...overrides,
  })

  it("creates when within 90 days of expiration", () => {
    const input = baseInput({ contracts: [contract()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("expiring_contract")
    expect((toCreate[0].metadata as { days_until_expiry: number }).days_until_expiry).toBeLessThanOrEqual(90)
  })

  it("uses 'high' severity when within 30 days", () => {
    const input = baseInput({
      contracts: [contract({ expirationDate: new Date("2026-05-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate[0].severity).toBe("high")
  })

  it("skips when >90 days out", () => {
    const input = baseInput({
      contracts: [contract({ expirationDate: new Date("2027-01-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips already-expired contracts", () => {
    const input = baseInput({
      contracts: [contract({ expirationDate: new Date("2026-01-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("still alerts when the stored status already says expiring", () => {
    const input = baseInput({ contracts: [contract({ status: "expiring" })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("expiring_contract")
  })

  it("skips inactive contracts", () => {
    const input = baseInput({
      contracts: [contract({ status: "draft" })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("honors a wider expiringWindowDays from facility settings", () => {
    // ~257 days out — far outside the default 90-day window.
    const input = baseInput({
      contracts: [contract({ expirationDate: new Date("2026-12-31") })],
      expiringWindowDays: 365,
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("expiring_contract")
    // Far-out alerts stay low severity (>30 days).
    expect(toCreate[0].severity).toBe("low")
  })

  it("honors a narrower expiringWindowDays from facility settings", () => {
    // ~44 days out — inside the default 90-day window, outside a
    // configured 30-day window.
    const input = baseInput({
      contracts: [contract()],
      expiringWindowDays: 30,
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("resolves when the contract is no longer expiring soon", () => {
    const input = baseInput({
      contracts: [],
      existingAlerts: [
        {
          id: "exp-1",
          alertType: "expiring_contract",
          contractId: "c-1",
          vendorId: "vend-1",
          metadata: { dedupeKey: "expiring_contract:c-1" },
          status: "new_alert",
        },
      ],
    })
    const { toResolve } = synthesizeAlertsForFacility(input)
    expect(toResolve).toEqual(["exp-1"])
  })
})

// ─── tier_threshold ──────────────────────────────────────────────

describe("synthesizer: tier_threshold", () => {
  const c = (overrides: Partial<SynthContract> = {}): SynthContract => ({
    id: "c-2",
    name: "Bulk Supply",
    status: "active",
    expirationDate: new Date("2027-01-01"),
    annualValue: 500000,
    vendorId: "vend-2",
    vendorName: "Bulk",
    currentSpend: 85000,
    tiers: [
      { tierNumber: 1, spendMin: 50000, spendMax: 99999, rebateValue: 0.02 },
      { tierNumber: 2, spendMin: 100000, spendMax: null, rebateValue: 0.03 },
    ],
    ...overrides,
  })

  it("creates when within the configured percent of the next tier", () => {
    // 85k of 100k → 15% gap — within 20%
    const input = baseInput({ contracts: [c()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("tier_threshold")
    const meta = toCreate[0].metadata as { target_tier: number; amount_needed: number }
    expect(meta.target_tier).toBe(2)
    expect(meta.amount_needed).toBe(15000)
  })

  it("skips when the gap exceeds the threshold percent", () => {
    // 50k of 100k = 50% gap
    const input = baseInput({ contracts: [c({ currentSpend: 50000 })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    // The configured threshold must NOT treat this as "close enough".
    expect(TIER_THRESHOLD_PERCENT).toBeLessThan(0.5)
    expect(toCreate).toEqual([])
  })

  it("skips when already past the top tier", () => {
    const input = baseInput({
      contracts: [c({ currentSpend: 200000 })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("resolves an existing tier alert when spend now exceeds the tier", () => {
    const input = baseInput({
      contracts: [c({ currentSpend: 110000 })], // already past tier 2
      existingAlerts: [
        {
          id: "tier-1",
          alertType: "tier_threshold",
          contractId: "c-2",
          vendorId: "vend-2",
          metadata: { dedupeKey: "tier_threshold:c-2:2" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toResolve).toEqual(["tier-1"])
  })
})

// ─── rebate_due ──────────────────────────────────────────────────

describe("synthesizer: rebate_due", () => {
  const rebate = (overrides: Partial<SynthRebate> = {}): SynthRebate => ({
    id: "p-1",
    contractId: "c-3",
    contractName: "Acme Q1",
    vendorId: "vend-3",
    vendorName: "Acme",
    payPeriodStart: new Date("2026-01-01"),
    payPeriodEnd: new Date("2026-03-31"),
    rebateEarned: 5000,
    rebateCollected: 0,
    collectionDate: null,
    ...overrides,
  })

  it("creates when a closed period has an uncollected earned rebate", () => {
    const input = baseInput({ rebates: [rebate()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("rebate_due")
    expect((toCreate[0].metadata as { amount: number }).amount).toBe(5000)
  })

  it("surfaces periods closed long ago, rolled up per contract", () => {
    const input = baseInput({
      rebates: [
        rebate({ id: "r-a", payPeriodStart: new Date("2023-01-01"), payPeriodEnd: new Date("2023-06-30"), rebateEarned: 300_000 }),
        rebate({ id: "r-b", payPeriodStart: new Date("2023-07-01"), payPeriodEnd: new Date("2023-12-31"), rebateEarned: 235_078 }),
        rebate({ id: "r-c", payPeriodStart: new Date("2024-01-01"), payPeriodEnd: new Date("2024-12-31"), rebateEarned: 1_000_000 }),
      ],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect((toCreate[0].metadata as { amount: number }).amount).toBe(1_535_078)
    expect(toCreate[0].description).toContain("across 3 periods")
  })

  it("counts rebateCollected without a collectionDate as uncollected, like the canonical collected reducer", () => {
    const input = baseInput({ rebates: [rebate({ rebateCollected: 1200 })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect((toCreate[0].metadata as { amount: number }).amount).toBe(5000)
  })

  it("skips rows that carry a collectionDate", () => {
    const input = baseInput({
      rebates: [rebate({ rebateCollected: 5000, collectionDate: new Date("2026-04-10") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips when the period has not ended yet", () => {
    const input = baseInput({
      rebates: [rebate({ payPeriodEnd: new Date("2026-12-31") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips zero-earned rows", () => {
    const input = baseInput({ rebates: [rebate({ rebateEarned: 0 })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("resolves when the rebate is now collected", () => {
    const input = baseInput({
      rebates: [rebate({ rebateCollected: 5000, collectionDate: new Date("2026-04-10") })],
      existingAlerts: [
        {
          id: "reb-1",
          alertType: "rebate_due",
          contractId: "c-3",
          vendorId: "vend-3",
          metadata: { dedupeKey: "rebate_due:c-3" },
          status: "new_alert",
        },
      ],
    })
    const { toResolve } = synthesizeAlertsForFacility(input)
    expect(toResolve).toEqual(["reb-1"])
  })
})

// ─── payment_due ─────────────────────────────────────────────────

describe("synthesizer: payment_due", () => {
  const sched = (overrides: Partial<SynthPaymentSchedule> = {}): SynthPaymentSchedule => ({
    id: "s-1",
    contractId: "cap-1",
    contractName: "MRI Capital",
    vendorId: "vend-4",
    vendorName: "Imaging Corp",
    amount: 25000,
    dueDate: new Date("2026-04-25"), // 7 days from NOW
    paidAt: null,
    ...overrides,
  })

  it("creates an alert within the lead window", () => {
    const input = baseInput({ paymentSchedules: [sched()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("payment_due")
  })

  it("marks past-due as high severity", () => {
    const input = baseInput({
      paymentSchedules: [sched({ dueDate: new Date("2026-04-10") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate[0].severity).toBe("high")
    expect(toCreate[0].title).toMatch(/past due/i)
  })

  it("skips fully-paid payments", () => {
    const input = baseInput({
      paymentSchedules: [sched({ paidAt: new Date("2026-04-15") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips payments too far in the future", () => {
    const input = baseInput({
      paymentSchedules: [sched({ dueDate: new Date("2026-12-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })
})

// ─── Whole-engine behavior ───────────────────────────────────────

describe("synthesizer: whole engine", () => {
  it("is idempotent — running twice with the same state produces the same deltas", () => {
    const input = baseInput({
      cogRecords: [
        {
          id: "r1",
          poNumber: "PO-A",
          vendorId: "v1",
          vendorName: "V1",
          inventoryNumber: "SKU",
          inventoryDescription: "item",
          unitCost: 5000,
          quantity: 1,
          extendedPrice: 5000,
          contractPrice: null,
          matchStatus: "off_contract_item",
          transactionDate: new Date("2026-04-15"),
        },
      ],
      contracts: [
        {
          id: "c-exp",
          name: "Exp Contract",
          status: "active",
          expirationDate: new Date("2026-05-15"),
          annualValue: 10000,
          vendorId: "v2",
          vendorName: "V2",
          currentSpend: 0,
          tiers: [],
        },
      ],
    })

    const first = synthesizeAlertsForFacility(input)
    expect(first.toCreate.length).toBeGreaterThan(0)

    // Simulate those alerts now being persisted → pass them back in.
    const existingAlerts: SynthExistingAlert[] = first.toCreate.map((a, i) => ({
      id: `new-${i}`,
      alertType: a.alertType,
      contractId: a.contractId ?? null,
      vendorId: a.vendorId ?? null,
      metadata: a.metadata,
      status: "new_alert",
    }))
    const second = synthesizeAlertsForFacility({ ...input, existingAlerts })
    expect(second.toCreate).toEqual([])
    expect(second.toResolve).toEqual([])
  })

  it("ignores existing alerts that don't carry a dedupeKey (legacy)", () => {
    const input = baseInput({
      existingAlerts: [
        {
          id: "legacy-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "v1",
          metadata: { somethingElse: true },
          status: "new_alert",
        },
      ],
    })
    const { toResolve } = synthesizeAlertsForFacility(input)
    expect(toResolve).toEqual([])
  })
})
